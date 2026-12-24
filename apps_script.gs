// 寵物王國：雲端資料庫 + 作業檢核表讀取（執行在你自己的 Google 帳號）
const PASSPHRASE = '請改成你自己的密語';   // ← 改掉它，網頁設定時要輸入同一個
const SHEET_ID   = '1a3XhjDEUXXWPl1X9lRb7M2wNMII5cMhbuAadu5ORkJU';
const SHEET_NAME = '作業檢核';
const FILE_NAME  = 'pokemon_classroom_state.json';
const PHOTO_NAME = 'pokemon_board_photo.txt';

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function photoFile_() {
  const it = DriveApp.getFilesByName(PHOTO_NAME);
  return it.hasNext() ? it.next() : null;
}
function readFile_(f) {
  // 讀雲端存檔：內容是空白（檔案被清空）就當成「還沒有資料」；剛好遇到別台正在寫入時，稍等再讀
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const s = f.getBlob().getDataAsString();
      if (!String(s).trim()) return { blank: true };
      return { o: JSON.parse(s) };
    } catch (e) { last = e; Utilities.sleep(400); }
  }
  throw last;
}
function propRev_() { return Number(PropertiesService.getScriptProperties().getProperty('rev')) || 0; }

const BACKUP_PREFIX = 'pokemon_classroom_backup_';
function tpDay_(ms) { return Utilities.formatDate(new Date(ms), 'Asia/Taipei', 'yyyy-MM-dd'); }
// 每天第一次存檔前，把「前一次的存檔內容」另存一份備份（保留 14 天）。備份失敗不影響存檔
function dailyBackup_(oldContent) {
  try {
    const props = PropertiesService.getScriptProperties();
    const day = tpDay_(Date.now());
    if (props.getProperty('bkDay') === day) return;
    if (!oldContent || !String(oldContent).trim()) return;
    JSON.parse(oldContent);
    const name = BACKUP_PREFIX + day + '.json';
    if (!DriveApp.getFilesByName(name).hasNext()) DriveApp.createFile(name, oldContent, MimeType.PLAIN_TEXT);
    props.setProperty('bkDay', day);
    const cut = tpDay_(Date.now() - 14 * 86400000);
    const all = DriveApp.searchFiles("title contains '" + BACKUP_PREFIX + "'");
    while (all.hasNext()) { const g = all.next(); const m = g.getName().match(/_(\d{4}-\d{2}-\d{2})\.json$/); if (m && m[1] < cut) g.setTrashed(true); }
  } catch (x) {}
}

function file_() {
  const it = DriveApp.getFilesByName(FILE_NAME);
  return it.hasNext() ? it.next() : null;
}

// 家長專屬連結：只憑「孩子專屬的長密碼」回傳那一位孩子的資料，其他同學的資料完全不會送出
function parent_(t) {
  t = String(t || '');
  if (t.length < 16) return out_({ error: 'invalid' });
  // 家長頁面常被同時開啟：結果暫存 20 秒，減少讀取雲端硬碟的次數，也比較不會偶爾失敗
  const cache = CacheService.getScriptCache();
  const ck = 'p_' + t;
  try { const hit = cache.get(ck); if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON); } catch (x) {}
  let st = null;
  for (let i = 0; i < 3 && !st; i++) {          // 剛好遇到老師端存檔、讀到一半時，稍等再讀
    try {
      const f = file_();
      if (!f) break;
      st = (JSON.parse(f.getBlob().getDataAsString()).state) || {};
    } catch (e) { Utilities.sleep(400); }
  }
  if (!st) return out_({ error: 'busy' });
  const kid = (st.students || []).find(s => s.token && s.token === t);
  if (!kid) return out_({ error: 'invalid' });
  // 作業狀態：n 未交、f 需訂正、d 已完成（太舊又沒要訂正的不顯示）
  const cut = new Date(); cut.setDate(cut.getDate() - 14);
  const cutKey = Utilities.formatDate(cut, 'Asia/Taipei', 'yyyy-MM-dd');
  const hwAll = (st.homework || []).map(h => {
    const d = kid.homeworks && kid.homeworks[h.id];
    const state = (!d || !d.completed) ? 'n' : (d.fix ? 'f' : 'd');
    return { title: h.title, state: state, completed: state === 'd', date: h.date || '', done: state === 'd' ? String((d && (d.fixDone || d.doneDate)) || '') : '' };
  });
  const todayK = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  const hw = hwAll.filter(h => !(h.date && h.date > todayK)).filter(h => !(h.date && h.date < cutKey && h.state !== 'f')).map(h => ({ title: h.title, state: h.state, completed: h.completed, date: h.date, done: h.done }));
  // 最近 30 天：每天的到校、請假、徽章（自動 + 老師給的）、當天作業（只回傳這位孩子自己的）
  const BD = { focus: ['👂', '上課專心'], nap: ['😴', '午休安靜休息'], duty: ['🎖️', '認真負責'], help: ['🤝', '樂於助人'], speak: ['🙋', '勇於發言／嘗試'], clean: ['🧹', '打掃認真'], tidy: ['🪑', '座位整齊乾淨'], basket: ['🧺', '抽屜籃整齊'], grow: ['🌱', '有進步'] };
  const lateT = String((((st.daily || {}).settings) || {}).lateTime || '07:50');
  const allDays = ((st.daily || {}).days) || {};
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  // 只列「有上課」的日子：那天至少有一位孩子有到班紀錄（週末、放假沒有人到班，就不會出現）
  let keys = Object.keys(allDays).filter(k => Object.keys((allDays[k] || {}).arrive || {}).length > 0);
  if (!keys.length) keys = [today];
  keys.sort().reverse();
  const days = keys.slice(0, 30).map(dk => {
    const dy = allDays[dk] || {};
    const arr = (dy.arrive || {})[kid.id];
    const lv = (dy.leave || {})[kid.id];
    const dh = hwAll.filter(h => h.date === dk);
    const gone = (dy.hwGone || {});
    Object.keys(gone).forEach(id => { const g = gone[id]; if (g && g.s && g.s[kid.id]) dh.push({ title: g.t, state: g.s[kid.id] }); });
    const bs = [];
    if (arr && !lv) {
      const late = (arr.late !== undefined && arr.late !== null) ? !!arr.late : String(arr.t).slice(0, 5) > lateT;
      if (!late) bs.push({ icon: '⏰', text: '準時到校' });
    }
    if (dh.length && dh.every(h => h.state === 'd')) bs.push({ icon: '📘', text: '作業完成' });
    if ((dy.brush || {})[kid.id]) bs.push({ icon: '🪥', text: '認真刷牙' });
    if ((dy.meal || {})[kid.id]) bs.push({ icon: '🍚', text: '吃光光' });
    const mb = (dy.bdg || {})[kid.id] || {};
    Object.keys(BD).forEach(k => {
      if (!mb[k]) return;
      let text = BD[k][1];
      if (k === 'duty' && typeof mb[k] === 'string' && mb[k] !== '1') text = '擔任' + mb[k] + '認真負責';
      bs.push({ icon: BD[k][0], text: text });
    });
    return { date: dk, arrive: arr ? String(arr.t).slice(0, 5) : '', leave: lv || '', badges: bs, hw: dh.map(h => ({ title: h.title, state: h.state })) };
  });
  const body = JSON.stringify({
    className: String(((st.daily || {}).settings || {}).className || ''),
    student: { seatNumber: kid.seatNumber, name: kid.name },
    homework: hw,
    days: days
  });
  try { cache.put(ck, body, 20); } catch (x) {}
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    if (e.parameter.action === 'parent') return parent_(e.parameter.t);
    if (e.parameter.key !== PASSPHRASE) return out_({ error: '密語錯誤' });
    const action = e.parameter.action;
    if (action === 'load') {
      const f = file_();
      if (!f) return out_({ state: null, rev: 0 });
      const rf = readFile_(f);
      if (rf.blank) return out_({ state: null, rev: propRev_() });
      return out_({ state: rf.o.state, rev: rf.o.rev });
    }
    if (action === 'backups') {
      const days = [];
      const it = DriveApp.searchFiles("title contains '" + BACKUP_PREFIX + "'");
      while (it.hasNext()) { const m = it.next().getName().match(/_(\d{4}-\d{2}-\d{2})\.json$/); if (m) days.push(m[1]); }
      days.sort().reverse();
      return out_({ days: days });
    }
    if (action === 'backup') {
      const day = String(e.parameter.day || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return out_({ error: '日期不對' });
      const it = DriveApp.getFilesByName(BACKUP_PREFIX + day + '.json');
      if (!it.hasNext()) return out_({ error: '找不到這天的備份' });
      const rf = readFile_(it.next());
      if (rf.blank) return out_({ error: '這份備份是空的' });
      return out_({ state: rf.o.state, rev: rf.o.rev });
    }
    if (action === 'photo') {
      const pf = photoFile_();
      return out_({ data: pf ? pf.getBlob().getDataAsString() : '' });
    }
    if (action === 'rev') {
      // 很輕量的「資料有沒有更新」查詢，讓其他裝置可以幾秒內同步
      const props = PropertiesService.getScriptProperties();
      let rev = props.getProperty('rev');
      if (rev === null) {
        const f = file_();
        const rf = f ? readFile_(f) : { blank: true };
        rev = rf.blank ? '0' : String(rf.o.rev || 0);
        props.setProperty('rev', rev);
      }
      return out_({ rev: Number(rev), v: 2 });
    }
    if (action === 'sheet') {
      const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(SHEET_NAME);
      const range = sh.getDataRange();
      // 新增作業（多出列／欄）時自動補上格線，只在表格大小改變時才做
      try {
        const dim = range.getNumRows() + 'x' + range.getNumColumns();
        const props = PropertiesService.getScriptProperties();
        if (props.getProperty('gridDim') !== dim) {
          range.setBorder(true, true, true, true, true, true, '#000000', SpreadsheetApp.BorderStyle.SOLID);
          props.setProperty('gridDim', dim);
        }
      } catch (x) {}
      // 作業名稱（A 欄）：依字數與欄寬自動縮放字級，單行顯示，不動欄寬
      try {
        const colA = sh.getRange(2, 1, Math.max(range.getNumRows() - 1, 1), 1);
        const names = colA.getValues().map(r => String(r[0]));
        const sig = names.join('|') + '#' + sh.getColumnWidth(1);
        const props2 = PropertiesService.getScriptProperties();
        if (props2.getProperty('nameSig') !== sig) {
          const w = sh.getColumnWidth(1) - 10; // 可用寬度（像素）
          const sizes = names.map(function (t) {
            let units = 0;
            for (const ch of t) units += ch.charCodeAt(0) > 255 ? 1 : 0.55;
            if (!units) return [10];
            const pt = Math.floor(w / (units * 1.9));
            return [Math.max(7, Math.min(14, pt))];
          });
          colA.setWrap(false).setHorizontalAlignment('center').setVerticalAlignment('middle');
          colA.setFontSizes(sizes);
          sh.setRowHeights(2, Math.max(range.getNumRows() - 1, 1), 21);
          props2.setProperty('nameSig', sig);
        }
      } catch (x) {}
      const values = range.getValues().map(r => r.map(c => String(c)));
      return out_({ values: values });
    }
    return out_({ error: '未知的動作' });
  } catch (err) {
    return out_({ error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (e.parameter.key !== PASSPHRASE) return out_({ error: '密語錯誤' });
    lock.waitLock(20000);
    const body = JSON.parse(e.postData.contents);
    if (e.parameter.action === 'photo') {
      const pf = photoFile_();
      const data = String(body.data || '');
      if (pf) pf.setContent(data); else DriveApp.createFile(PHOTO_NAME, data, MimeType.PLAIN_TEXT);
      return out_({ ok: true });
    }
    const f = file_();
    let curRev = 0;
    if (f) { const rf = readFile_(f); curRev = rf.blank ? propRev_() : (rf.o.rev || 0); }
    // 防止兩台同時存檔時互相蓋掉：存檔者必須是「看過最新版」的人，否則請他重新合併再存
    if (body.base !== undefined && body.base !== null && Number(body.base) !== curRev) return out_({ error: 'CONFLICT:' + curRev });
    const rev = curRev + 1;
    const content = JSON.stringify({ rev: rev, state: body.state });
    if (f) { try { dailyBackup_(f.getBlob().getDataAsString()); } catch (x) {} }
    if (f) f.setContent(content); else DriveApp.createFile(FILE_NAME, content, MimeType.PLAIN_TEXT);
    PropertiesService.getScriptProperties().setProperty('rev', String(rev));
    return out_({ ok: true, rev: rev });
  } catch (err) {
    return out_({ error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}
