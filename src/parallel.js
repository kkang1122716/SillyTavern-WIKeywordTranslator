// One plan per confirmed translation, shared with the optional context retry.
import { clampInt, waitForRequest } from './core.js';

export function makePlan(s, profiles, notify = () => {}) {
    const limit = clampInt(s.aiParallel, 1, 5, 1);
    const ids = Array.from({ length: limit }, (_, i) =>
        i && s.aiDistribute ? s.aiExtras?.[i - 1] : s.aiProfile);
    if (limit > 1 && ids.some(id => !id)) throw new Error('병렬 번역은 설정에서 각 요청에 저장된 연결 프로필을 선택해 주세요.');
    const names = ids.map(id => {
        if (!id) return '현재 연결';
        const profile = profiles.find(p => p.id === id);
        if (!profile) throw new Error('선택한 연결 프로필이 없어요. 설정에서 다시 골라 주세요.');
        return profile.name;
    });
    return { ids, names, limit, notify, owners: new Map(), pauseUntil: 0 };
}

export function rateDelay(error) {
    // ConnectionManagerRequestService wraps provider errors in Error.cause.
    let limited = false, delay = 3000;
    for (let depth = 0; error && depth < 5; depth++, error = error.cause) {
        const status = error.status ?? error.response?.status ?? error.code;
        if (Number(status) === 429 || /\b429\b|rate[ _-]?limit|too many requests|resource_exhausted/i.test(error.message ?? String(error))) limited = true;
        const headers = error.response?.headers ?? error.headers;
        const retry = headers?.get?.('Retry-After') ?? headers?.['retry-after'];
        if (retry != null) {
            const ms = Number.isFinite(Number(retry)) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
            delay = Math.max(delay, ms || 0);
        }
    }
    return limited ? delay : 0;
}

// Only simultaneous requests compete for slots. Never release a job until all sent requests settle.
export async function scheduleChunks(chunks, link, plan, delay, cancelled, send, wait = waitForRequest) {
    const slots = plan.ids.map((id, index) => ({ id, index, ready: 0 }));
    const queue = chunks.map((chunk, i) => ({ i, chunk, uids: chunk.map(g => String(g.entry.uid)) }));
    const distributed = new Set(plan.ids).size > 1;
    const active = new Map();
    const splitting = new Set();
    let failure;
    function take(slot) {
        if (slot.retry) {
            const task = slot.retry;
            slot.retry = null;
            return task;
        }
        // Prefer the profile already handling a related entry, but let idle slots help.
        let best = -1, score = -1;
        for (let j = 0; j < queue.length; j++) {
            const task = queue[j];
            if (task.uids.some(id => splitting.has(id))) continue;
            if (!distributed) { best = j; break; }
            let owner;
            for (const id of task.uids) {
                owner = plan.owners.get(id);
                if (!owner && link) {
                    for (const neighbor of link.links.get(id) || []) {
                        owner = plan.owners.get(neighbor);
                        if (owner) break;
                    }
                }
                if (owner) break;
            }
            const rank = !owner ? 1 : owner === slot.id ? 2 : 0;
            if (rank > score) { best = j; score = rank; }
            if (rank === 2 || j >= 31) break;
        }
        if (best < 0) return;
        const task = queue.splice(best, 1)[0];
        for (const id of task.uids) {
            if (task.chunk[0].end != null) splitting.add(id);
            if (!distributed) continue;
            plan.owners.set(id, slot.id);
            for (const other of link?.links.get(id) || []) {
                if (!plan.owners.has(other)) plan.owners.set(other, slot.id);
            }
        }
        return task;
    }
    async function execute(slot, task) {
        try {
            await send(task.i, slot.id, slot.index);
        } catch (error) {
            const cooldown = rateDelay(error);
            if (cooldown && !cancelled()) {
                plan.limit = Math.max(1, plan.limit - 1);
                plan.pauseUntil = Math.max(plan.pauseUntil, Date.now() + cooldown);
                if (!task.retried && cooldown <= 60000) slot.retry = { ...task, retried: true };
                plan.notify(plan.limit, !!slot.retry);
            }
            if (!slot.retry) failure ??= error;
        } finally {
            if (!slot.retry) for (const id of task.uids) splitting.delete(id);
            slot.ready = Date.now() + delay;
        }
    }
    while (!cancelled() && !failure && (queue.length || slots.some(s => s.retry))) {
        const now = Date.now();
        const idle = slots.filter(s => !active.has(s)).sort((a, b) => Number(!!b.retry) - Number(!!a.retry));
        let wake = Infinity;
        for (const slot of idle) {
            if (active.size >= plan.limit || cancelled()) break;
            const ready = Math.max(plan.pauseUntil, slot.ready);
            if (ready > now) { wake = Math.min(wake, ready); continue; }
            const task = take(slot);
            if (!task) continue;
            const request = execute(slot, task).finally(() => active.delete(slot));
            active.set(slot, request);
        }
        if (!queue.length && !slots.some(s => s.retry)) { await Promise.all(active.values()); continue; }
        if (active.size && (active.size >= plan.limit || wake === Infinity)) await Promise.race(active.values());
        else if (wake !== Infinity) await wait(Math.max(0, wake - Date.now()), cancelled);
        else break;
    }
    await Promise.all(active.values());
    if (failure) throw failure;
}
