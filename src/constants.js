// Fixed values: languages, labels, prompts, settings defaults.

export const MODULE = 'wi_keyword_translator';
export const MAX_UNDO = 15;

export const LANGS = [
    { code: 'zh-CN', label: '중국어 간체', en: 'Simplified Chinese' },
    { code: 'zh-TW', label: '중국어 번체', en: 'Traditional Chinese' },
    { code: 'en', label: '영어', en: 'English' },
    { code: 'ja', label: '일본어', en: 'Japanese' },
    { code: 'ko', label: '한국어', en: 'Korean' },
];
export const langLabel = (code) => (code === 'chat' ? '채팅 속 표기' : LANGS.find((l) => l.code === code)?.label ?? code);
export const langEn = (code) => LANGS.find((l) => l.code === code)?.en ?? code;

export const DEFAULT_RULES = [
    '아래는 롤플레이 로어북(월드인포)의 트리거 키워드야. 롤플레이 본문에 실제로 등장할 표기로 번역해.',
    '- 한국어 키워드는 소리만 적혀 있어서 한자가 여러 개일 수 있어(예: 기사 → 記事/騎士/技師). 같은 엔트리의 제목·다른 키워드·내용을 근거로 가장 맞는 뜻을 골라.',
    '- 인물·문파·지명·무공·물건 같은 고유명사는 소리만 옮기지 말고, 그 작품/장르에서 쓰는 정식 표기로 써. 유명 작품의 고유명사면 원작 표기를 따라.',
    '- 일반 명사는 그 언어 원어민이 본문에서 실제로 쓰는 단어로 써.',
    '- 가장 좋은 표기 하나만 주고, 흔히 쓰이는 다른 표기가 있을 때만 하나 더 줘.',
    '- 근거가 부족해서 확신이 없으면 후보를 2개까지 주고 그 항목에 "unsure": true를 붙여.',
    '- 엔트리 제목/내용은 뜻을 고르기 위한 참고용이야. 그 자체는 번역하지 마.',
    '- 이미 목표 언어로 된 키워드는 그대로 돌려줘.',
].join('\n');
/** Default prompt of 1.0.0–1.0.6; a saved copy of it is treated as "default" so users get the new one. */
export const OLD_DEFAULT_RULES = [
    '아래는 롤플레이 로어북(월드인포)의 트리거 키워드야. 롤플레이 본문에서 실제로 쓰일 표기로 번역해.',
    '- 인물·문파·지명·무공·물건 같은 고유명사는 소리만 옮기지 말고, 그 언어권에서 자연스럽게 쓰는 정식 표기(동아시아 이름은 알맞은 한자)로 써.',
    '- 엔트리 제목/내용은 뜻을 고르기 위한 참고용이야. 그 자체는 번역하지 마.',
    '- 가장 좋은 표기 하나만 주고, 흔히 쓰이는 다른 표기가 있을 때만 하나 더 줘.',
    '- 이미 목표 언어로 된 키워드는 그대로 돌려줘.',
].join('\n');
export const AI_CONTEXTS = {
    keywords: '키워드만 (제목 + 같은 엔트리의 다른 키워드)',
    snippet: '본문 일부',
    full: '월드인포 전문',
};
export const AI_CONTEXT_SHORT = { keywords: '키워드만', snippet: '본문 일부', full: '전문' };
/** Translation methods: [name, cost]. */
export const PROVIDER_CARDS = {
    google: ['Google 번역', '무료 · 토큰 0'],
    bing: ['Bing 번역', '무료 · 토큰 0'],
    ai: ['AI 번역', '토큰 사용'],
};
export const UI_THEMES = { auto: '기본', light: '라이트', dark: '다크' };

export const AI_SYSTEM = 'You are a precise translation engine for roleplay lorebook keywords. Output only valid JSON.';
export const AI_SYSTEM_DIAG = 'You analyze roleplay text against lorebook entries. Output only valid JSON.';

// Recommended speed values (safe for free translators and most API rate limits)
export const SPEED_DEFAULTS = Object.freeze({
    freeBatch: 30,       // keywords per Google/Bing request
    freeDelay: 500,      // ms between Google/Bing requests
    aiBatch: 30,         // keywords per AI request
    aiDelay: 1500,       // ms between AI requests
    chatEntries: 60,     // entries per AI diagnosis request
    diagChunkChars: 8000, // chat chars per AI diagnosis request
    aiChunkChars: 12000, // max prompt chars per AI translation request (matters with content sent)
});
/** Allowed [min, max] of each speed value. */
export const SPEED_LIMITS = Object.freeze({
    freeBatch: [1, 50],
    freeDelay: [0, 30000],
    aiBatch: [5, 100],
    aiDelay: [0, 60000],
    chatEntries: [5, 200],
    diagChunkChars: [1000, 60000],
    aiChunkChars: [3000, 100000],
});

export const defaultSettings = Object.freeze({
    langs: ['zh-CN'],
    provider: 'google',
    includeSecondary: false,
    aiHint: '',
    aiProfile: '',      // '' = current connection
    aiRules: '',        // '' = DEFAULT_RULES
    aiContext: 'keywords', // what AI translation sees: 'keywords' | 'snippet' | 'full'
    contentChars: 300,  // snippet length for aiContext 'snippet'
    contentStart: 0,    // snippet start offset (characters)
    snippetBy: 'chars', // 'chars' (start + length) | 'sections' (chosen sub-headings, front chars when an entry has none)
    snippetSections: [], // heading titles for snippetBy 'sections'
    cheapRetry: false,  // experimental: keywords only first, then content only for keywords the AI was unsure about
    aiLinked: true,     // share book overview, related entries and decided translations between requests
    overviewChars: 4000, // max size of the book overview sent with each AI request
    verifyBack: false,
    backProvider: 'free', // 'free' (Google/Bing) | 'ai'
    verifyCompare: false,
    aliasFromContent: true, // also propose other names (자·호…) written in the entry content
    // diagnose
    diagRange: 'recent', // 'recent' | 'range' | 'all'
    diagMsgs: 100,
    diagFrom: 0,
    diagTo: 100,
    diagHidden: false,
    diagScope: 'added', // 'added' (only keywords this extension added) | 'all'
    diagSecondary: false,
    // language cleanup
    cleanLangs: [],
    cleanScope: 'added',
    ...SPEED_DEFAULTS,
    wiButton: true,
    uiTheme: 'auto',    // 'auto' (follow SillyTavern theme) | 'light' | 'dark'
    // server-side data
    autoCache: true, cacheBooks: [], includeConstant: false, perEntry: false,
    originals: {}, allowOriginalUndo: false, splitFull: false,
    undoLog: [],        // [{time, book, added:{uid:{f:[w]}}, removed:{uid:{f:[w]}}}]
    addedReg: {},       // {book: {"uid:f": {word: lang}}}
    migratedLF: false,
});
