/* The only bridge between the windows and the main process. Windows get
 * these calls and nothing else: no Node, no file system, no keys. */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (ch) => (arg) => ipcRenderer.invoke(ch, arg);
const on = (ch) => (fn) => {
  const h = (_, data) => fn(data);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('cocoon', {
  settings: { get: invoke('settings:get'), set: invoke('settings:set'), onChange: on('settings:changed') },
  keys: { status: invoke('keys:status'), set: (name, value) => ipcRenderer.invoke('keys:set', { name, value }), test: invoke('keys:test'), reopen: invoke('keys:reopen') },
  openrouter: { models: invoke('openrouter:models') },
  roar: { models: invoke('roar:models') },
  gemini: { models: invoke('gemini:models') },
  openai: { models: invoke('openai:models') },
  claude: { models: invoke('claude:models') },
  updates: { check: invoke('updates:check'), status: invoke('updates:status'), open: invoke('updates:open'), later: invoke('updates:later'), onAvailable: on('update:available') },
  account: { signup: invoke('cocoon:signup'), verify: invoke('cocoon:verify'), request: invoke('cocoon:request'), disconnect: invoke('cocoon:disconnect') },
  templates: { list: invoke('templates:list') },
  pictures: { add: invoke('pictures:add'), replaceSketch: invoke('pictures:replaceSketch'), update: invoke('pictures:update'), remove: invoke('pictures:remove'),
    read: invoke('pictures:read'), strokes: invoke('pictures:strokes'), onChange: on('pictures:changed') },
  recording: {
    create: invoke('recording:create'), update: invoke('recording:update'), types: invoke('recording:types'),
    saveWho: invoke('recording:saveWho'), readWho: invoke('recording:readWho'), dropWho: invoke('recording:dropWho'), reveal: invoke('recording:reveal'),
    /* Where a picked or dropped file is on disk, so the app can copy it. */
    pathFor: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  },
  live: {
    available: invoke('live:available'), open: invoke('live:open'), commit: invoke('live:commit'), close: invoke('live:close'),
    audio: (m) => ipcRenderer.send('live:audio', m), onEvent: on('live:event'),
  },
  meeting: {
    start: invoke('meeting:start'), current: invoke('meeting:current'), end: invoke('meeting:end'),
    hear: invoke('meeting:hear'), lines: invoke('meeting:lines'), update: invoke('meeting:update'),
    myNotes: invoke('meeting:myNotes'), shot: invoke('meeting:shot'), shotUse: invoke('meeting:shotUse'),
    notes: invoke('meeting:notes'), ask: invoke('meeting:ask'), saveNotes: invoke('meeting:saveNotes'),
    speakers: invoke('meeting:speakers'), transcript: invoke('meeting:transcript'),
    get: invoke('meeting:get'), remove: invoke('meeting:remove'), reveal: invoke('meeting:reveal'),
    onBegin: on('meeting:begin'), onShot: on('meeting:shot'), onState: on('meeting:state'),
  },
  meetings: { list: invoke('meetings:list'), openFolder: invoke('meetings:openFolder'), chooseFolder: invoke('meetings:chooseFolder'), onChange: on('meetings:changed') },
  panel: { hover: (on) => ipcRenderer.send('panel:hover', !!on), collapse: invoke('panel:collapse'), close: invoke('panel:close'), openHome: invoke('panel:openHome'), onConfirmClose: on('panel:confirm-close') },
  dock: {
    // used by the panel
    status: invoke('dock:status'), state: (d) => ipcRenderer.send('dock:state', d), level: (d) => ipcRenderer.send('dock:level', d),
    onOn: on('dock:on'), onAct: on('dock:act'),
    // used by the pill
    onState: on('dock:state'), onLevel: on('dock:level'), onHover: on('dock:hover'),
    act: (a) => ipcRenderer.send('dock:act', a), size: invoke('dock:size'), drag: (d) => ipcRenderer.send('dock:drag', d),
  },
  look: { logo: invoke('look:logo'), logoClear: invoke('look:logoClear') },
  dict: {
    audio: invoke('dict:audio'), recordKey: invoke('dict:recordKey'), cancelled: () => ipcRenderer.send('dict:cancelled'),
    onStart: on('dict:start'), onStop: on('dict:stop'), onCancel: on('dict:cancel'), onHandsFree: on('dict:handsfree'), onHistory: on('dict:history'),
  },
  models: {
    ollamaStatus: invoke('ollama:status'), ollamaPull: invoke('ollama:pull'), ollamaCancel: invoke('ollama:cancel'), ollamaDelete: invoke('ollama:delete'),
    sysInfo: invoke('sys:info'),
    whisperDownload: invoke('whisper:download'), whisperRemove: invoke('whisper:remove'), onProgress: on('models:progress'),
    hfSearch: invoke('hf:search'), hfInspect: invoke('hf:inspect'), hfAddHear: invoke('hf:addHear'), hfForgetHear: invoke('hf:forgetHear'), hfOllamaName: invoke('hf:ollamaName'),
  },
  engine: {
    onCall: on('engine:call'),
    reply: (msg) => ipcRenderer.send('engine:reply', msg),
    progress: (data) => ipcRenderer.send('engine:progress', data),
    ready: () => ipcRenderer.send('engine:ready'),
  },
  voice: { analyse: invoke('voice:analyse'), load: invoke('voice:load'), known: invoke('voices:known'), list: invoke('voices:list'), save: invoke('voices:save'), forget: invoke('voices:forget') },
  home: { onNavigate: on('home:navigate') },
  file: { save: invoke('file:save') },
  exports: { sizes: invoke('export:sizes'), doc: invoke('export:doc'), zip: invoke('export:zip'), onProgress: on('export:progress') },
  link: { open: invoke('link:open') },
  sound: {
    write: (d) => ipcRenderer.send('sound:write', d), index: (d) => ipcRenderer.send('sound:index', d),
    status: invoke('sound:status'), read: invoke('sound:read'), save: invoke('sound:save'),
    rehear: invoke('sound:rehear'), stop: invoke('sound:stop'), forget: invoke('sound:forget'), done: invoke('sound:done'), waiting: invoke('sound:waiting'), gaps: invoke('sound:gaps'), missed: invoke('sound:missed'), onProgress: on('sound:progress'), onGone: on('sound:gone'),
  },
  perms: { get: invoke('perms:get'), ask: invoke('perms:ask'), renew: invoke('perms:renew') },
  hotkeys: { apply: invoke('hotkeys:apply') },
  calendar: { status: invoke('calendar:status'), upcoming: invoke('calendar:upcoming'), add: invoke('calendar:add'), remove: invoke('calendar:remove'),
    rename: invoke('calendar:rename'), refresh: invoke('calendar:refresh'), start: invoke('calendar:start'), join: invoke('calendar:join'), onChange: on('calendar:changed') },
  people: { list: invoke('people:list'), get: invoke('people:get'), save: invoke('people:save'), remove: invoke('people:remove'), names: invoke('people:names'), assign: invoke('people:assign'), unassign: invoke('people:unassign'), merge: invoke('people:merge'), onChange: on('people:changed') },
  insights: { get: invoke('insights:get'), run: invoke('insights:run'), onChange: on('insights:changed') },
  stats: { dashboard: invoke('stats:dashboard'), onChange: on('stats:changed') },
  graph: { get: invoke('graph:get'), edit: invoke('graph:edit') },
  find: { search: invoke('find:search'), answer: invoke('find:answer') },
  assist: { cue: invoke('assist:cue'), reply: invoke('assist:reply'), research: invoke('assist:research') },
  sync: { list: invoke('sync:list'), suggest: invoke('sync:suggest'), choose: invoke('sync:choose'), save: invoke('sync:save'), remove: invoke('sync:remove'), runAll: invoke('sync:runAll'), onDone: on('sync:done') },
  wellbeing: { glass: invoke('wellbeing:glass') },
  mcp: { info: invoke('mcp:info'), copy: invoke('mcp:copy') },
});
