// Local structural evidence only. No entry values or titles are returned as reasons.
const headers = [
    ['world', /^(세계관|세계 설정|필수 설정|기본 설정|worldbuilding|world info|world setting|lore|世界观|世界觀|世界観|世界设定|世界設定)/i],
    ['faction', /^(세력|가문|문파|조직|길드|가족|faction|family|clan|guild|organization|势力|勢力|家族|门派|門派|组织|組織|阵营|陣営|ギルド)/i],
    ['place', /^(지역|장소|지명|도시|국가|region|place|location|city|country|地区|地區|地域|地点|地點|場所|城市|都市|国家|國家)/i],
    ['person', /^(인물 프로필|인물|캐릭터|등장인물|프로필|npc|li|character|profile|person|人物|角色|登场人物|登場人物|キャラクター|プロフィール)/i],
];

// Synonymous headings count as one signal, even in a multilingual entry.
const fields = new Map();
function field(type, label, names) {
    const signal = { type, label };
    for (const name of names.split('|')) fields.set(name, signal);
}
field('person', '나이', '나이|연령|age|年龄|年齡|年齢|歳');
field('person', '성별', '성별|gender|sex|性别|性別');
field('person', '외모', '외모|외형|인상착의|appearance|looks|look|外貌|外表|容貌|外見|容姿');
field('person', '성격', '성격|성향|personality|temperament|性格|个性|個性');
field('person', '말투', '말투|화법|speech|speech style|speech pattern|说话方式|語氣|语气|口調|話し方');
field('person', '직업', '직업|occupation|profession|职业|職業');
field('person', '인간관계', '인간관계|대인관계|relationships|人际关系|人際關係|人間関係');
field('faction', '구성원', '구성원|소속원|조직원|members|membership|family members|成员|成員|構成員|メンバー');
field('faction', '지도자', '지도자|수장|가주|문주|leader|leadership|首领|首領|领袖|領袖|当主|党首');
field('faction', '조직 구조', '조직도|조직 구조|계급 체계|hierarchy|ranks|organization structure|组织结构|組織結構|組織構成|階級');
field('faction', '동맹', '동맹|동맹 세력|allies|alliances|盟友|同盟');
field('faction', '거점', '본거지|거점|headquarters|总部|總部|本拠地|本部');
field('place', '위치', '위치|소재지|location|coordinates|位置|所在地|坐标|座標');
field('place', '지형', '지형|지리|terrain|geography|地形|地理');
field('place', '기후', '기후|climate|气候|氣候|気候');
field('place', '인구', '인구|population|人口');
field('place', '주요 시설', '주요 시설|명소|landmarks|facilities|主要设施|主要設施|主要施設|名所');
field('place', '주변 지역', '주변 지역|인접 지역|nearby areas|borders|周边地区|周邊地區|周辺地域');
field('world', '역사', '역사|연대기|history|timeline|历史|歷史|歴史|年表');
field('world', '규칙', '규칙|세계 법칙|rules|world rules|规则|規則|世界法則|ルール');
field('world', '사회 체계', '사회 체계|사회 구조|social structure|社会结构|社會結構|社会構造');
field('world', '시대 배경', '시대 배경|era|时代背景|時代背景');

export function analyzeEntry(entry) {
    const body = String(entry.content || '').slice(0, 8192).trim();
    for (const [raw, reason] of [[entry.comment, '제목 표시'], [body.split('\n', 1)[0], '첫 줄 표시']]) {
        const head = String(raw || '').replace(/^[^\p{L}\p{N}]+/u, '');
        for (const [type, pattern] of headers) {
            const prefix = head.match(pattern)?.[0];
            if (!prefix) continue;
            // A sentence beginning with "Family" or "Lore" is not a type label.
            const rest = head.slice(prefix.length);
            if (/^\s*(?:$|[:：|/·=\-–—\]】)」>])/u.test(rest) || (/^(npc|li)$/i.test(prefix) && /^\s/.test(rest))) {
                return { type, status: 'auto', candidates: [type], reason };
            }
        }
    }

    const scores = new Map();
    // Inspect field names, never mentions in ordinary sentences.
    for (const part of body.split(/[\r\n|;；,，。{}【\[]+/u)) {
        const key = part.slice(0, 64).match(/^[-*#>•\s"'【\[]*([\p{L}][\p{L} _-]{0,32})[*"'\s]*(?:[:：=\]】]|$)/u)?.[1];
        if (!key) continue;
        const signal = fields.get(key.toLowerCase().trim().replace(/[ _-]+/g, ' '));
        if (!signal) continue;
        if (!scores.has(signal.type)) scores.set(signal.type, new Set());
        scores.get(signal.type).add(signal.label);
    }
    const ranked = [...scores].sort((a, b) => b[1].size - a[1].size);
    if (!ranked.length) return { type: 'other', status: 'unknown', candidates: [], reason: '분류 단서 없음' };
    const [best, clues] = ranked[0];
    const lead = clues.size - (ranked[1]?.[1].size || 0);
    // World entries are excluded by default. Never exclude on inferred evidence alone.
    const confident = best !== 'world' && lead >= 2;
    const matches = ranked.filter(([, set]) => set.size === clues.size);
    return {
        type: confident ? best : 'other',
        status: confident ? 'auto' : 'review',
        candidates: matches.map(([type]) => type),
        reason: matches.flatMap(([, set]) => [...set].slice(0, 3)).join(' · '),
    };
}
