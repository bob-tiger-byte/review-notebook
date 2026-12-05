'use strict';

const subjects = {math:'算数', japanese:'国語', science:'理科', social:'社会', english:'英語'};
const roles = {question:'問題', studentAnswer:'自分の解答', officialAnswer:'模範解答（任意）'};
const app = document.querySelector('#app');
const nav = document.querySelector('#nav');
const notice = document.querySelector('#notice');
let db;
let page = 'home';
let problemList = [];
let section = 'math';
let filter = 'all';
let draft;
let review;
let printRows = [];
let renderVersion = 0;
let noticeTimer;
let urls = [];
let busy = false;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function button(text, action, className, type = 'button') {
  const element = node('button', text, className);
  element.type = type;
  if (action) element.addEventListener('click', action);
  return element;
}
function group(...children) {
  const element = node('div', null, 'actions');
  element.append(...children);
  return element;
}
function flash(text) {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 4200);
}
function dateKey(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((value, index) => String(value).padStart(index ? 2 : 4, '0')).join('-');
}
function deadline(source, months) {
  const date = new Date(source);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + months);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(last, day));
  return date.toISOString();
}
function request(query) {
  return new Promise((resolve, reject) => {
    query.onsuccess = () => resolve(query.result);
    query.onerror = () => reject(query.error);
  });
}
function transaction(stores, run) {
  const tx = db.transaction(stores, 'readwrite');
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('保存処理が中断されました'));
  });
  try { run(tx); } catch (error) {
    tx.abort();
    return done.catch(() => { throw error; });
  }
  return done;
}
async function openDB() {
  const opening = indexedDB.open('review-notebook', 1);
  opening.onupgradeneeded = () => {
    const database = opening.result;
    const problems = database.createObjectStore('problems', {keyPath:'id'});
    for (const key of ['subject', 'createdAt', 'expiresAt']) problems.createIndex(key, key);
    for (const name of ['images', 'attempts']) {
      const store = database.createObjectStore(name, {keyPath:'id'});
      store.createIndex('problemId', 'problemId');
    }
  };
  db = await request(opening);
}
function all(store) {
  return request(db.transaction(store).objectStore(store).getAll());
}
function related(store, id) {
  return request(db.transaction(store).objectStore(store).index('problemId').getAll(id));
}
function deleteRelated(store, id) {
  const cursor = store.index('problemId').openCursor(id);
  cursor.onsuccess = () => {
    const entry = cursor.result;
    if (entry) { entry.delete(); entry.continue(); }
  };
}
function removeProblems(ids) {
  return transaction(['problems','images','attempts'], tx => {
    for (const id of ids) {
      tx.objectStore('problems').delete(id);
      deleteRelated(tx.objectStore('images'), id);
      deleteRelated(tx.objectStore('attempts'), id);
    }
  });
}
async function refresh() {
  const now = new Date().toISOString();
  problemList = (await all('problems')).filter(problem => problem.expiresAt > now)
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const past = await request(db.transaction('problems').objectStore('problems')
    .index('expiresAt').getAllKeys(IDBKeyRange.upperBound(now)));
  if (past.length) await removeProblems(past);
}
function image(blob, alt, className) {
  const img = node('img', null, className);
  const url = URL.createObjectURL(blob);
  urls.push(url);
  img.src = url;
  img.alt = alt;
  return img;
}
function field(label, input) {
  const wrapper = node('label', label, 'field');
  wrapper.append(input);
  return wrapper;
}
function select(entries, value) {
  const element = node('select');
  for (const [key, name] of entries) {
    const option = node('option', name);
    option.value = key;
    element.append(option);
  }
  element.value = value;
  return element;
}
function go(next, force = false) {
  if (busy) return;
  if (draft?.dirty && !force && !confirm('入力中の変更を破棄しますか？')) return;
  draft = null;
  review = null;
  page = next;
  render();
}
function heading(title, previous, action) {
  if (previous) app.append(button('戻る', previous, 'back'));
  const row = node('div', null, 'heading');
  row.append(node('h1', title));
  if (action) row.append(action);
  app.append(row);
}
function empty(text) { return node('p', text, 'empty'); }
function dateRange() {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 6);
  return [dateKey(start), dateKey(end)];
}
function home() {
  const [start] = dateRange();
  const hero = node('section', null, 'hero');
  hero.append(node('h1', '間違えた問題を、もう一度。'),
    node('p', '直近7日間に登録した問題 ' + problemList.filter(p => dateKey(new Date(p.createdAt)) >= start).length + '問'),
    button('＋ 問題を登録', () => edit(), 'primary'));
  const grid = node('div', null, 'grid');
  for (const [key, name] of Object.entries(subjects)) {
    const unpassed = problemList.filter(p => p.subject === key && p.status === 'open').length;
    const tile = button(null, () => { section = key; filter = 'all'; go('list'); }, 'subject');
    tile.append(node('b', name), node('span', '未クリア ' + unpassed + '問', 'chip'));
    grid.append(tile);
  }
  app.append(hero, node('h2', '教科'), grid);
}
function list() {
  heading(subjects[section] + 'の問題', () => go('home'), button('＋ 問題を登録', () => edit(null, section), 'primary'));
  const filters = node('div', null, 'filters');
  for (const [key, name] of [['all','すべて'],['open','未クリア'],['cleared','クリア']]) {
    const choice = button(name, () => { filter = key; render(); });
    choice.setAttribute('aria-pressed', filter === key);
    filters.append(choice);
  }
  const results = node('div', null, 'stack');
  for (const problem of problemList.filter(p => p.subject === section && (filter === 'all' || p.status === filter))) {
    const row = button(null, () => go('detail:' + problem.id), 'record');
    const label = node('span');
    label.append(node('b', problem.topic || '単元未設定'), node('small', dateKey(new Date(problem.createdAt))));
    row.append(label, node('span', problem.status === 'cleared' ? 'クリア' : '未クリア', 'chip'));
    results.append(row);
  }
  app.append(filters, results.childElementCount ? results : empty('表示する問題はありません。'));
}
async function edit(problem, subject = 'math') {
  const version = renderVersion;
  const stored = problem ? await related('images', problem.id) : [];
  if (version !== renderVersion) return;
  draft = {problem, subject:problem?.subject || subject, topic:problem?.topic || '', note:problem?.note || '',
    photos:Object.fromEntries(stored.map(entry => [entry.role, entry])), dirty:false};
  page = 'edit';
  render();
}
async function decode(blob) {
  const img = new Image();
  const url = URL.createObjectURL(blob);
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });
    return img;
  } finally { URL.revokeObjectURL(url); }
}
async function photoData(blob) {
  const img = await decode(blob);
  const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = node('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.drawImage(img,0,0,canvas.width,canvas.height);
  const file = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .88));
  if (!file) throw new Error('画像を保存できません');
  return {file, width:canvas.width, height:canvas.height};
}
async function crop(role) {
  const snapshot = draft;
  const source = snapshot.photos[role];
  const img = await decode(source.file);
  if (draft !== snapshot) return;
  const dialog = document.querySelector('#cropper');
  const canvas = dialog.querySelector('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const context = canvas.getContext('2d');
  let start, end;
  function paint() {
    context.drawImage(img,0,0);
    if (!start || !end) return;
    const [x,y,w,h] = box();
    context.fillStyle = '#14664f33';
    context.fillRect(x,y,w,h);
    context.strokeStyle = '#14664f';
    context.lineWidth = Math.max(2, canvas.width / 200);
    context.strokeRect(x,y,w,h);
  }
  function box() {
    return [Math.min(start.x,end.x), Math.min(start.y,end.y), Math.abs(end.x-start.x), Math.abs(end.y-start.y)];
  }
  function point(event) {
    const rect = canvas.getBoundingClientRect();
    return {x:Math.round(Math.min(canvas.width,Math.max(0,(event.clientX-rect.left)*canvas.width/rect.width))),
      y:Math.round(Math.min(canvas.height,Math.max(0,(event.clientY-rect.top)*canvas.height/rect.height)))};
  }
  canvas.onpointerdown = event => { canvas.setPointerCapture(event.pointerId); start = end = point(event); paint(); };
  canvas.onpointermove = event => { if (canvas.hasPointerCapture(event.pointerId) && start) { end = point(event); paint(); } };
  canvas.onpointerup = event => { end = point(event); paint(); };
  dialog.onclose = async () => {
    if (dialog.returnValue !== 'apply' || !start || !end || snapshot !== draft) return;
    const [x,y,w,h] = box();
    if (w < 12 || h < 12) { flash('もう少し広い範囲を選んでください。'); return; }
    const output = node('canvas');
    output.width = w;
    output.height = h;
    output.getContext('2d').drawImage(img,x,y,w,h,0,0,w,h);
    const file = await new Promise(resolve => output.toBlob(resolve,'image/jpeg',.92));
    if (file && draft === snapshot) { draft.photos[role] = {file,width:w,height:h}; draft.dirty = true; render(); }
  };
  dialog.returnValue = '';
  paint();
  dialog.showModal();
}
function editor(confirming) {
  heading(confirming ? '登録内容を確認' : draft.problem ? '問題を編集' : '問題を登録',
    () => confirming ? (page = 'edit', render()) : go(draft.problem ? 'detail:' + draft.problem.id : 'home'));
  const columns = node('div', null, 'columns');
  const pictures = node('div', null, 'panel stack');
  const inputs = node('div', null, 'panel stack');
  const subject = select(Object.entries(subjects), draft.subject);
  const topic = node('input'); topic.value = draft.topic; topic.maxLength = 100;
  const memo = node('textarea'); memo.value = draft.note; memo.maxLength = 800;
  for (const [input,key] of [[subject,'subject'],[topic,'topic'],[memo,'note']]) {
    input.addEventListener('input', () => { draft[key] = input.value; draft.dirty = true; });
  }
  inputs.append(field('教科', subject), field('単元（任意）', topic), field('メモ（任意）', memo));
  const next = button(confirming ? '保存する' : '内容を確認', confirming ? save : () => { page = 'confirm'; render(); }, 'primary');
  next.disabled = !draft.photos.question || !draft.photos.studentAnswer;
  inputs.append(next);
  for (const [role,label] of Object.entries(roles)) {
    const widget = document.querySelector('#upload').content.cloneNode(true);
    widget.querySelector('legend').textContent = label;
    const oldImage = widget.querySelector('img');
    if (draft.photos[role]) {
      oldImage.replaceWith(image(draft.photos[role].file,label));
      const action = widget.querySelector('.crop');
      action.hidden = false;
      action.onclick = () => crop(role).catch(() => flash('画像を開けませんでした。'));
      if (role === 'officialAnswer') widget.querySelector('fieldset').append(button('画像を外す', () => { delete draft.photos[role]; draft.dirty = true; render(); }));
    }
    for (const input of widget.querySelectorAll('input')) {
      input.setAttribute('aria-label', label + (input.hasAttribute('capture') ? 'を撮影' : 'の写真を選択'));
      input.onchange = async () => {
        const snapshot = draft;
        const file = input.files[0];
        if (!file) return;
        try {
          const prepared = await photoData(file);
          if (snapshot !== draft) return;
          draft.photos[role] = prepared;
          draft.dirty = true;
          render();
        } catch { flash('画像を読めませんでした。JPEGまたはPNGをお試しください。'); }
      };
    }
    pictures.append(widget);
  }
  columns.append(pictures,inputs);
  app.append(columns);
}
async function save() {
  if (busy || !draft.photos.question || !draft.photos.studentAnswer) return;
  busy = true;
  const control = app.querySelector('.primary');
  control.disabled = true;
  const now = new Date().toISOString();
  const base = draft.problem || {id:crypto.randomUUID(), createdAt:now, expiresAt:deadline(now,12), status:'open', clearedAt:null, errorTags:[]};
  const problem = {...base, subject:draft.subject, topic:draft.topic.trim() || null, note:draft.note.trim(), updatedAt:now};
  try {
    await transaction(['problems','images'], tx => {
      tx.objectStore('problems').put(problem);
      const images = tx.objectStore('images');
      for (const role of Object.keys(roles)) {
        const id = problem.id + ':' + role;
        const photo = draft.photos[role];
        if (photo) images.put({...photo,id,role,problemId:problem.id});
        else images.delete(id);
      }
    });
    await refresh();
    section = problem.subject;
    filter = 'all';
    busy = false;
    go('list',true);
    flash('問題を保存しました。');
  } catch { flash('保存できませんでした。端末の空き容量を確認し、もう一度お試しください。'); }
  finally { busy = false; control.disabled = false; }
}
async function detail(id, version) {
  const problem = problemList.find(p => p.id === id);
  if (!problem) { go('home'); return; }
  section = problem.subject;
  heading(problem.topic || subjects[problem.subject] + 'の問題', () => go('list'));
  const pictures = await related('images', id);
  if (version !== renderVersion) return;
  const panel = node('div', null, 'panel stack');
  panel.append(node('span', subjects[problem.subject] + ' · ' + (problem.status === 'cleared' ? 'クリア' : '未クリア'), 'chip'));
  for (const photo of pictures.sort((a,b) => Object.keys(roles).indexOf(a.role) - Object.keys(roles).indexOf(b.role))) {
    const section = node(photo.role === 'question' ? 'div' : 'details');
    section.append(node(photo.role === 'question' ? 'h2' : 'summary', roles[photo.role]), image(photo.file,roles[photo.role],'problem-image'));
    panel.append(section);
  }
  if (problem.note) panel.append(node('p', problem.note));
  panel.append(group(button('この問題を復習', () => startReview(problem), 'primary'), button('編集', () => edit(problem)),
    button('削除', async () => {
      if (!confirm('この問題、写真、復習履歴を削除しますか？')) return;
      try { await removeProblems([id]); await refresh(); go('list'); }
      catch { flash('削除に失敗しました。もう一度お試しください。'); }
    }, 'danger')));
  app.append(panel);
}
function printPage() {
  heading('週次プリント');
  const [from,to] = dateRange();
  const form = node('form', null, 'panel stack');
  const start = node('input'); start.type = 'date'; start.value = from; start.required = true;
  const end = node('input'); end.type = 'date'; end.value = to; end.required = true;
  const subject = select([['all','全教科'],...Object.entries(subjects)],'all');
  const count = node('p', '', 'muted');
  const preview = node('div', null, 'preview');
  const print = button('印刷', () => window.print());
  const pdf = button('A4 PDFを保存', async () => {
    pdf.disabled = true;
    try {
      const output = await makePdf(printRows);
      const url = URL.createObjectURL(output);
      const link = node('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.download = 'weekly-review.pdf';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch { flash('PDFを作成できませんでした。'); }
    finally { pdf.disabled = printRows.length === 0; }
  }, 'primary');
  let selection = 0;
  async function update() {
    const version = ++selection;
    const view = renderVersion;
    pdf.disabled = print.disabled = true;
    const records = problemList.filter(p => {
      const day = dateKey(new Date(p.createdAt));
      return day >= start.value && day <= end.value && (subject.value === 'all' || p.subject === subject.value);
    }).sort((a,b) => Object.keys(subjects).indexOf(a.subject) - Object.keys(subjects).indexOf(b.subject));
    const bundle = await Promise.all(records.map(async p => ({problem:p, photos:await related('images',p.id)})));
    if (version !== selection || view !== renderVersion) return;
    printRows = bundle;
    count.textContent = start.value > end.value ? '終了日は開始日以降にしてください。' : records.length + '問';
    const paper = node('div', null, 'paper');
    paper.append(node('h2', '復習プリント'), node('p', start.value + ' ～ ' + end.value));
    const answers = node('section', null, 'answers');
    answers.append(node('h2', '模範解答'));
    bundle.forEach(({problem,photos},index) => {
      const number = '問' + (index + 1);
      const question = node('section',null,'print-question');
      question.append(node('b', number + '　' + subjects[problem.subject]));
      const photo = photos.find(entry => entry.role === 'question');
      if (photo) question.append(image(photo.file,number));
      question.append(node('div',null,'answer-line'));
      paper.append(question);
      const answer = photos.find(entry => entry.role === 'officialAnswer');
      if (answer) {
        const block = node('section',null,'print-question');
        block.append(node('b',number), image(answer.file, number + 'の模範解答'));
        answers.append(block);
      }
    });
    if (answers.children.length > 1) paper.append(answers);
    preview.replaceChildren(records.length ? paper : empty('この期間の問題はありません。'));
    document.querySelector('#printout').replaceChildren(...(records.length ? [paper.cloneNode(true)] : []));
    pdf.disabled = print.disabled = !records.length;
  }
  const safeUpdate = () => update().catch(() => flash('問題を読み込めませんでした。'));
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('change',safeUpdate);
  form.append(field('開始日',start),field('終了日',end),field('教科',subject),count,group(pdf,print));
  const columns = node('div',null,'columns');
  columns.append(form,preview);
  app.append(columns);
  safeUpdate();
}

async function makePdf(rows) {
  const encoder = new TextEncoder();
  const pages = [];
  const canvas = node('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d');
  let y = 0;
  function begin(title) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,1240,1754);
    ctx.fillStyle = '#153e34';
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText(title,70,115);
    y = 170;
  }
  async function finish() {
    const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.87));
    pages.push(new Uint8Array(await blob.arrayBuffer()));
  }
  begin('復習プリント');
  for (const role of ['question','officialAnswer']) {
    const images = rows.map((row,index) => ({...row,index,photo:row.photos.find(photo => photo.role === role)})).filter(row => row.photo);
    if (role === 'officialAnswer' && images.length) { await finish(); begin('模範解答'); }
    for (const row of images) {
      const img = await decode(row.photo.file);
      const scale = Math.min(1100 / img.naturalWidth, 605 / img.naturalHeight);
      const width = img.naturalWidth * scale;
      const height = img.naturalHeight * scale;
      const block = height + (role === 'question' ? 116 : 76);
      if (y + block > 1680) { await finish(); begin(role === 'question' ? '復習プリント' : '模範解答'); }
      ctx.fillStyle = '#153e34';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('問' + (row.index + 1) + '　' + subjects[row.problem.subject],70,y + 32);
      ctx.drawImage(img,70,y + 49,width,height);
      if (role === 'question') {
        ctx.fillStyle = '#8d9c96';
        ctx.fillRect(70,y + block - 18,1100,2);
      }
      y += block;
    }
  }
  await finish();
  const parts = [];
  const offsets = [0];
  let size = 0;
  function write(value) {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    parts.push(bytes);
    size += bytes.byteLength;
  }
  function object(id, value, stream) {
    offsets[id] = size;
    write(id + ' 0 obj\n' + value);
    if (stream) { write('\nstream\n'); write(stream); write('\nendstream'); }
    write('\nendobj\n');
  }
  write('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_,i) => (3+i*3)+' 0 R').join(' ') + '] >>');
  const draw = encoder.encode('q 595.28 0 0 841.89 0 0 cm /Im0 Do Q');
  for (const [i, jpeg] of pages.entries()) {
    const id = 3 + i * 3;
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ' + (id+1) + ' 0 R >> >> /Contents ' + (id+2) + ' 0 R >>');
    object(id+1,'<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>',jpeg);
    object(id+2,'<< /Length ' + draw.length + ' >>',draw);
  }
  const xref = size;
  write('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) write(String(offset).padStart(10,'0') + ' 00000 n \n');
  write('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
  return new Blob(parts,{type:'application/pdf'});
}
async function startReview(problem) {
  const version = renderVersion;
  const [photos, history] = await Promise.all([related('images',problem.id),related('attempts',problem.id)]);
  if (version !== renderVersion) return;
  const base = (history.length + 1) * 100 + 400;
  const rate = [10,20,25,30][history.length % 4];
  const variant = problem.subject === 'math' && /割合|割引/.test(problem.topic || '') ?
    {key:base + '-' + rate, question:base + '円の商品を' + rate + '％引きで買います。代金はいくらですか？',
      answer:base * (100 - rate) / 100, hint:'定価を100％として、支払う割合を求めましょう。'} : null;
  review = {id:problem.id, photos, variant, result:null, hint:false};
  page = 'review';
  render();
}
function reviewPage() {
  heading('今日の復習');
  if (!review) {
    const candidates = problemList.filter(p => p.status === 'open');
    const frequency = new Map();
    for (const item of candidates) {
      const key = item.subject + ':' + (item.topic || item.id);
      frequency.set(key,(frequency.get(key) || 0) + 1);
    }
    candidates.sort((a,b) => frequency.get(b.subject + ':' + (b.topic || b.id)) - frequency.get(a.subject + ':' + (a.topic || a.id)));
    app.append(node('p', '未クリアの問題を、同じ単元の登録件数が多い順に表示します。', 'muted'));
    if (!candidates.length) { app.append(empty('復習できる問題はありません。')); return; }
    const stack = node('div', null, 'stack');
    for (const item of candidates) {
      stack.append(button(subjects[item.subject] + '　' + (item.topic || '単元未設定'), () => startReview(item).catch(() => flash('復習を開始できませんでした。')), 'record'));
    }
    app.append(stack);
    return;
  }
  const problem = problemList.find(p => p.id === review.id);
  if (!problem) { review = null; render(); return; }
  const panel = node('div',null,'panel stack');
  panel.append(node('h2', subjects[problem.subject] + '・' + (problem.topic || '解き直し')));
  const question = review.photos.find(p => p.role === 'question');
  const solution = review.photos.find(p => p.role === 'officialAnswer');
  if (review.variant) {
    panel.append(node('p',review.variant.question));
    if (review.result === null) {
      const form = node('form',null,'stack');
      const input = node('input'); input.type = 'number'; input.step = 'any'; input.required = true;
      const hint = node('p',review.variant.hint,'muted'); hint.hidden = !review.hint;
      form.append(field('答え（円）',input),group(button('ヒント',() => { review.hint = true; hint.hidden = false; }),button('答え合わせ',null,'primary','submit')),hint);
      form.onsubmit = event => { event.preventDefault(); recordAttempt(input.valueAsNumber === review.variant.answer); };
      panel.append(form);
    }
  } else {
    if (question) panel.append(image(question.file,'問題','problem-image'));
    if (solution && review.result === null) {
      const details = node('details');
      details.append(node('summary','模範解答を見る'),image(solution.file,'模範解答','problem-image'));
      details.ontoggle = () => { if (details.open) review.hint = true; };
      panel.append(details);
    }
    if (review.result === null) panel.append(group(button('正解',() => recordAttempt(true),'primary'),button('もう一度',() => recordAttempt(false))));
  }
  if (review.result !== null) {
    panel.append(node('p', review.result ? '正解です。' : 'もう一度練習しましょう。'));
    if (review.variant) panel.append(node('p','正解は ' + review.variant.answer + '円です。'));
    if (solution && !review.variant) panel.append(image(solution.file,'模範解答','problem-image'));
    if (problem.status === 'cleared') panel.append(node('p','クリアしました。','chip'));
    panel.append(button('復習する問題を選ぶ',() => go('review'),'primary'));
  }
  app.append(panel);
}
async function recordAttempt(correct) {
  if (busy || review.result !== null) return;
  busy = true;
  const current = review;
  const problem = problemList.find(p => p.id === current.id);
  const now = new Date().toISOString();
  const entry = {id:crypto.randomUUID(),problemId:problem.id,mode:current.variant ? 'variant' : 'original',variantKey:current.variant?.key || null,
    result:correct ? 'correct' : 'incorrect',usedHint:current.hint,answeredAt:now,localDate:dateKey()};
  try {
    const history = await related('attempts',problem.id);
    const passing = [...history,entry].filter(item => item.mode === entry.mode && item.result === 'correct' && !item.usedHint);
    const cleared = problem.status === 'open' && correct && !entry.usedHint &&
      passing.some(item => item.localDate !== entry.localDate && (entry.mode === 'original' || item.variantKey !== entry.variantKey));
    await transaction(['problems','attempts'],tx => {
      tx.objectStore('attempts').put(entry);
      if (cleared) tx.objectStore('problems').put({...problem,status:'cleared',clearedAt:now,updatedAt:now,expiresAt:deadline(now,1)});
    });
    await refresh();
    current.result = correct;
    render();
  } catch { flash('結果の記録に失敗しました。'); }
  finally { busy = false; }
}
function render() {
  const version = ++renderVersion;
  for (const url of urls) URL.revokeObjectURL(url);
  urls = [];
  document.querySelector('#printout').replaceChildren();
  printRows = [];
  app.replaceChildren();
  for (const tab of nav.querySelectorAll('button')) {
    if (tab.dataset.page === page) tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
  }
  window.scrollTo(0,0);
  if (page === 'home') home();
  else if (page === 'list') list();
  else if (page === 'edit' || page === 'confirm') editor(page === 'confirm');
  else if (page === 'print') printPage();
  else if (page === 'review') reviewPage();
  else if (page.startsWith('detail:')) detail(page.slice(7),version).catch(() => flash('問題を読み込めませんでした。'));
}
async function init() {
  try {
    await openDB();
    await refresh();
    document.querySelector('#brand').onclick = () => go('home');
    nav.onclick = event => { if (event.target.dataset.page) go(event.target.dataset.page); };
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible' || draft || busy) return;
      try {
        await refresh();
        if (review && !problemList.some(item => item.id === review.id)) review = null;
        render();
      } catch { flash('保存した問題を確認できませんでした。'); }
    });
    render();
  } catch {
    app.replaceChildren(empty('端末の保存領域を開けませんでした。Safariの通常モードで開き直してください。'));
    nav.hidden = true;
  }
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
init();
