/* Bill需省：語音記帳。解析文字後辨識完直接存成一筆帳目。 */
(function (root) {
  'use strict';

  var DIGIT = { 零: 0, '〇': 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  var UNIT = { 十: 10, 百: 100, 千: 1000 };

  // 中文數字轉阿拉伯數字，支援口語「兩百五」=250、「一萬二」=12000
  function cnNumber(s) {
    var total = 0, section = 0, num = 0, lastUnit = 1, zero = false;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (c in DIGIT) {
        num = DIGIT[c];
        if (num === 0) zero = true;
      } else if (c in UNIT) {
        section += (num || 1) * UNIT[c];
        lastUnit = UNIT[c]; num = 0; zero = false;
      } else if (c === '萬' || c === '万') {
        total = (total + section + num || 1) * 10000;
        section = 0; num = 0; lastUnit = 10000; zero = false;
      }
    }
    if (num && !zero && lastUnit >= 100) num *= lastUnit / 10;
    return total + section + num;
  }

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function toDate(s) { var p = s.split('-'); return new Date(Date.UTC(+p[0], p[1] - 1, +p[2])); }
  function shift(today, days) { var d = toDate(today); d.setUTCDate(d.getUTCDate() + days); return iso(d); }
  function anyNum(s) { return /^\d+$/.test(s) ? +s : cnNumber(s); }

  var N = '[\\d一二兩三四五六七八九十]{1,3}';

  function takeDate(text, today) {
    var rel = [['大前天', -3], ['前天', -2], ['昨天', -1], ['昨晚', -1], ['今天', 0], ['今晚', 0], ['今早', 0]];
    var m = text.match(new RegExp('(?:(\\d{4})年)?(' + N + ')月(' + N + ')[日號号]?'))
      || text.match(/(?:^|[^\d.])()(\d{1,2})\/(\d{1,2})(?![\d\/])/);
    if (m) {
      var y = m[1] ? +m[1] : +today.slice(0, 4), mo = anyNum(m[2]), da = anyNum(m[3]);
      var d = new Date(Date.UTC(y, mo - 1, da));
      if (d.getUTCMonth() === mo - 1 && d.getUTCDate() === da) {
        if (!m[1] && iso(d) > today) d.setUTCFullYear(y - 1);
        return { date: iso(d), rest: text.replace(m[0], ' ') };
      }
    }
    m = text.match(/(上)?(?:星期|禮拜|週|周)([一二三四五六日天])/);
    if (m) {
      var want = '日一二三四五六'.indexOf(m[2] === '天' ? '日' : m[2]);
      var now = toDate(today).getUTCDay();
      var back;
      if (m[1]) back = ((now + 6) % 7) + 7 - ((want + 6) % 7); // 上週X：以週一為一週開始
      else back = (now - want + 7) % 7;
      return { date: shift(today, -back), rest: text.replace(m[0], ' ') };
    }
    for (var i = 0; i < rel.length; i++) {
      if (text.indexOf(rel[i][0]) >= 0) return { date: shift(today, rel[i][1]), rest: text.replace(rel[i][0], ' ') };
    }
    return { date: null, rest: text };
  }

  function takeAmount(text) {
    // 店名裡的數字不是金額
    var masked = text.replace(/7\s*-\s*(11|eleven)|五十嵐|50嵐|85度[Cc]/gi, function (s) { return new Array(s.length + 1).join('＿'); });
    var re = /\d+(?:,\d{3})*(?:\.\d+)?(?:\s*[萬万])?|[一二兩两三四五六七八九十][零〇一二兩两三四五六七八九十百千萬万]*/g;
    var list = [], m;
    while ((m = re.exec(masked))) {
      var raw = m[0], after = masked.slice(m.index + raw.length), before = masked.slice(0, m.index);
      var money = /^\s*(元|塊|块|圓)/.exec(after);
      var arabic = /^\d/.test(raw);
      if (!money && /^\s*(杯|個|个|份|張|件|瓶|次|人|包|碗|顆|本|盒|號|月|日|點|歲|天|碼|樓|折|%|公升)/.test(after)) continue;
      if (!money && !arabic && !/[十百千萬万]/.test(raw)) continue;
      var value = arabic ? parseFloat(raw.replace(/,/g, '')) * (/[萬万]$/.test(raw) ? 10000 : 1) : cnNumber(raw);
      if (!(value > 0)) continue;
      var score = (money ? 4 : 0) + (/(花了?|付了?|共|總共|\$)\s*$/.test(before) ? 2 : 0) + (arabic ? 1 : 0);
      list.push({ value: value, start: m.index, end: m.index + raw.length + (money ? money[0].length : 0), score: score });
    }
    if (!list.length) return { amount: null, rest: text };
    var best = list[0];
    for (var i = 1; i < list.length; i++) if (list[i].score >= best.score) best = list[i];
    return { amount: Math.round(best.value * 100) / 100, rest: text.slice(0, best.start) + ' ' + text.slice(best.end) };
  }

  var PAY_ALIAS = [
    [/刷卡|信用卡/, /信用卡/],
    [/現金|现金|付現/, /現金/],
    [/轉帳|匯款/, /轉帳/],
    [/line\s*pay|賴配/i, /line\s*pay/i],
    [/街口/, /街口/],
    [/悠遊卡/, /悠遊/]
  ];

  function takePayment(text, names) {
    var sorted = names.slice().sort(function (a, b) { return b.length - a.length; });
    for (var i = 0; i < sorted.length; i++) {
      var esc = sorted[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
      var m = text.match(new RegExp('(?:用|付)?' + esc, 'i'));
      if (m) return { payment: sorted[i], rest: text.replace(m[0], ' ') };
    }
    for (var j = 0; j < PAY_ALIAS.length; j++) {
      var said = text.match(new RegExp('(?:用|付)?(?:' + PAY_ALIAS[j][0].source + ')', 'i'));
      if (!said) continue;
      for (var k = 0; k < names.length; k++) {
        if (PAY_ALIAS[j][1].test(names[k])) return { payment: names[k], rest: text.replace(said[0], ' ') };
      }
    }
    return { payment: null, rest: text };
  }

  // [說到的詞, 對應的分類名稱]
  var HINTS = [
    [/早餐|早午餐|蛋餅|飯糰|吐司/, /早餐/],
    [/午餐|中餐|午飯|中飯|便當/, /午餐|中餐/],
    [/晚餐|晚飯/, /晚餐/],
    [/冰淇淋|霜淇淋|剉冰|刨冰|雪花冰|冰棒|豆花/, /冰品/],
    [/宵夜|消夜/, /宵夜/],
    [/點心|零食|蛋糕|餅乾/, /點心|零食/],
    [/飲料|奶茶|紅茶|綠茶|咖啡|拿鐵|手搖|豆漿|果汁|五十嵐|50嵐/, /飲料|咖啡/],
    [/火鍋|麻辣鍋/, /火鍋/],
    [/生鮮|買菜|青菜|水果|全聯/, /生鮮|食材/],
    [/悠遊卡|儲值/, /悠遊/],
    [/影印|列印/, /影印/],
    [/加油|汽油|機油/, /加油|油/],
    [/捷運|公車|火車|高鐵|計程車|uber/i, /捷運|公車|大眾|交通|高鐵|計程車/i],
    [/停車/, /停車/],
    [/娃娃機|夾娃娃/, /娃娃/],
    [/電影/, /電影|娛樂/],
    [/薪水|薪資|獎金/, /薪|獎金|收入/],
    [/牛肉麵|拉麵|麵|飯|水餃|鍋貼|漢堡|披薩|滷味|鹹酥雞/, /吃|餐/]
  ];

  function findCategory(text, cats, typeHint) {
    var pool = cats.filter(function (c) { return !typeHint || c.type === typeHint; });
    var byLength = pool.slice().sort(function (a, b) { return b.sub.length - a.sub.length; });
    var i, j, hit;
    // 1. 直接說出子分類，完整名稱優先
    for (i = 0; i < byLength.length; i++) {
      if (byLength[i].sub !== '其他' && text.indexOf(byLength[i].sub) >= 0) return byLength[i];
    }
    for (i = 0; i < byLength.length; i++) {
      var parts = byLength[i].sub.split(/[\/、]/);
      for (j = 0; j < parts.length; j++) {
        if (parts[j] && parts[j] !== '其他' && text.indexOf(parts[j]) >= 0) return byLength[i];
      }
    }
    // 2. 常見詞彙
    for (i = 0; i < HINTS.length; i++) {
      if (!HINTS[i][0].test(text)) continue;
      hit = pool.filter(function (c) { return HINTS[i][1].test(c.sub); })[0];
      if (hit) return hit;
    }
    // 3. 只說出大分類，或詞彙只能對到大分類：取「其他」或第一個
    function inMajor(test) {
      var list = pool.filter(function (c) { return test(c.major); });
      return list.filter(function (c) { return c.sub === '其他'; })[0] || list[0] || null;
    }
    hit = inMajor(function (m) { return m !== '收入' && text.indexOf(m) >= 0; });
    if (hit) return hit;
    for (i = 0; i < HINTS.length; i++) {
      if (!HINTS[i][0].test(text)) continue;
      hit = inMajor(function (m) { return HINTS[i][1].test(m); });
      if (hit) return hit;
    }
    return null;
  }

  function parse(input, opts) {
    var text = String(input || '')
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); })
      .replace(/[，。、！？,!?](?!\d)/g, ' ')
      .trim();
    // 「備註」之後的內容整段當備註，不參與金額與分類判斷
    var note = '', memo = text.match(/(?:[備备被倍貝背]\s*[註注住祝柱]|備忘)(?:是|為|寫)?[\s:：]*(.*)$/);
    if (memo) { note = memo[1].trim().slice(0, 100); text = text.slice(0, memo.index).trim(); }
    var d = takeDate(text, opts.today);
    var p = takePayment(d.rest, opts.payments || []);
    var a = takeAmount(p.rest);
    var income = /薪水|薪資|收入|獎金|利息|退款|退稅|中獎|入帳|賺|收到|零用錢/.test(text);
    var category = findCategory(a.rest, opts.categories || [], income ? 'income' : null);
    var rest = a.rest;
    if (category) {
      category.sub.split(/[\/、]/).concat(category.major).forEach(function (w) {
        if (w && w !== '其他' && w !== '收入') rest = rest.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!店)'), ' ');
      });
    }
    var item = rest
      .replace(/支出|收入|花了|花費|付了|總共|一共|記帳|幫我記/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s的用付花$]+|[\s的用付花了$]+$/g, '');
    return {
      type: category ? category.type : income ? 'income' : null,
      amount: a.amount,
      date: d.date,
      payment: p.payment,
      category: category,
      item: item.slice(0, 30),
      note: note
    };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { parse: parse, cnNumber: cnNumber }; return; }

  // 接起分段辨識結果。Android／三星手機常把「同一句」越傳越長，中途還會改字、改空格
  // （一百→100），直接相接會整句重複，所以同一句的新版本要取代舊版本。
  function bare(s) { return s.replace(/[\s，。、！？,.!?：:]/g, ''); }
  function merge(a, b) {
    var x = bare(a), y = bare(b);
    if (!x) return b;
    if (!y) return a;
    var n = 0;
    while (n < x.length && n < y.length && x[n] === y[n]) n++;
    if (n === x.length) return b;               // b 是 a 的加長版
    if (n === y.length) return a;               // b 是舊的短版本
    if (n >= 4 && n * 2 >= x.length) return b;  // 開頭大半相同：改字後的新版本
    return a + (/\d$/.test(a) && /^\d/.test(b) ? ' ' : '') + b;
  }

  // 停頓後，有些手機只回傳新講的那一段，不能拿它蓋掉前面講過的內容。
  // 回傳 true 代表 b 是另一段話，而不是 a 的改字或加長版。
  function isNewPart(a, b) {
    var x = bare(a), y = bare(b), hit = 0;
    if (!x || !y || x.indexOf(y) === 0 || y.indexOf(x) === 0) return false;
    if (/^([備备被倍貝背][註注住祝柱]|備忘|信用卡|刷卡|現金|付現|轉帳)/.test(y)) return !/^([備备被倍貝背][註注住祝柱]|備忘|信用卡|刷卡|現金|付現|轉帳)/.test(x);
    // 前一段停在「備註」，下一段只有備註內容：接上去，不能把「備註」兩個字蓋掉
    if (/([備备被倍貝背][註注住祝柱]|備忘)[是為寫:：]*$/.test(x) && !/([備备被倍貝背][註注住祝柱]|備忘)/.test(y)) return true;
    if (x.length < 4) return false;
    for (var i = 0; i < x.length - 1; i++) if (y.indexOf(x.slice(i, i + 2)) >= 0) hit++;
    return hit * 2 < x.length - 1;
  }

  var ERRORS = {
    'not-allowed': '麥克風權限被拒絕，請到瀏覽器的網站設定開啟',
    'service-not-allowed': '這個瀏覽器或桌面版不能使用語音辨識',
    'language-not-supported': '這個瀏覽器不支援中文語音辨識',
    'audio-capture': '找不到可用的麥克風',
    'network': '語音辨識需要網路，目前連不上',
    'no-speech': '沒有聽到聲音，沒有記帳'
  };

  // 聽到的結果直接存成一筆帳目
  function save(r, ctx) {
    if (r.amount === null) { ctx.toast('聽不出金額，沒有記帳，請再說一次'); return; }
    var type = r.type || ctx.type;
    var pool = ctx.categories.filter(function (c) { return c.type === type; });
    var cat = r.category || pool.filter(function (c) { return c.sub === '其他'; })[0] || pool[0];
    if (!cat) { ctx.toast('還沒有' + (type === 'income' ? '收入' : '支出') + '分類，沒有記帳'); return; }
    var tx = {
      ledger_id: ctx.ledger.id, type: type, amount: r.amount,
      major_category: cat.major, sub_category: cat.sub,
      date: r.date || ctx.date, item_name: r.item, note: r.note,
      payment_method: r.payment || ctx.payment || '現金',
      payer_id: ctx.user.uid,
      payer_nickname: (ctx.profile && ctx.profile.nickname) || (ctx.user.email ? ctx.user.email.split('@')[0] : '使用者'),
      created_ms: Date.now()
    };
    var done = '已記帳：' + cat.sub + ' ' + ctx.symbol + ' ' + tx.amount.toLocaleString();
    if (ctx.demo) { ctx.onDemoSave(tx); ctx.toast(done); ctx.close(); return; }
    var write = root.firebase.firestore().collection('transactions').add(tx);
    // 帳目會立刻寫進手機端，不等雲端回應就關閉視窗；真的失敗再跳提示
    write.then(null, function (e) { ctx.toast('儲存失敗：' + e.message); });
    ctx.toast(done); ctx.close();
  }

  function VoiceEntry(props) {
    var R = root.React, h = R.createElement;
    var onS = R.useState(false), listening = onS[0];
    var busyS = R.useState(false), busy = busyS[0];
    var phaseS = R.useState(''), phase = phaseS[0]; // 'wait' 已聽到金額、'saving' 收尾中
    var sess = R.useRef(null), latest = R.useRef(props), row = R.useRef(null);
    var modeS = R.useState(function () { try { return root.localStorage.getItem('wt_entry_mode') === 'voice'; } catch (e) { return false; } });
    var voice = modeS[0], topS = R.useState(0);
    R.useLayoutEffect(function () { if (row.current) topS[1](row.current.parentNode.offsetTop + row.current.parentNode.offsetHeight + 8); }, [voice]);
    function choose(next) {
      if (!next && sess.current) stop();
      modeS[1](next);
      try { root.localStorage.setItem('wt_entry_mode', next ? 'voice' : 'manual'); } catch (e) {}
    }
    latest.current = props;

    function stop() {
      var x = sess.current;
      sess.current = null;
      if (x) {
        clearTimeout(x.quiet); clearTimeout(x.limit); clearTimeout(x.again);
        if (x.rec) { x.rec.onresult = x.rec.onerror = x.rec.onend = null; try { x.rec.abort(); } catch (e) {} }
      }
      onS[1](false);
      phaseS[1]('');
    }
    R.useEffect(function () { return stop; }, []);

    function fail(message) { stop(); latest.current.toast(message); }

    function finalize() {
      var x = sess.current;
      if (!x) return;
      var heard = merge(x.heard, x.current), now = latest.current;
      stop();
      if (!heard) { now.toast(ERRORS['no-speech']); return; }
      function broken(e) { busyS[1](false); now.toast('記帳失敗：' + ((e && e.message) || e)); }
      try {
        var saving = now.onApply(parse(heard, { today: now.today, categories: now.categories, payments: now.payments }));
        if (saving && saving.then) {
          busyS[1](true);
          saving.then(function () { busyS[1](false); }, broken);
        }
      } catch (e) { broken(e); }
    }

    // 聽到金額後 1.2 秒沒有新的辨識結果就停止收音並記帳（手機回傳常延遲，太短會漏掉備註）；還沒聽到金額時最多等 3 秒；開麥克風後 5 秒沒聲音就關閉。
    // 瀏覽器中途自己結束就接著聽，前後段落接起來
    var QUIET = 1200, FLUSH = 1000, NO_AMOUNT = 3000, UNFINISHED = 3000;
    function waitFor(heard) {
      var now = latest.current;
      var r = parse(heard, { today: now.today, categories: now.categories, payments: now.payments });
      if (r.amount === null) return NO_AMOUNT;
      // 剛說完「備註」「用」，內容還沒講，多等一下
      return /([備备]\s*[註注]|備忘|用)[\s，,：:是為]*$/.test(heard) ? UNFINISHED : QUIET;
    }
    // 用 stop() 而不是直接中斷，讓手機把已經收到、還沒回傳的字送完再記帳
    function wrapUp() {
      var x = sess.current;
      if (!x || x.stopping) return;
      if (!x.rec) { finalize(); return; }
      x.stopping = true;
      phaseS[1]('saving');
      clearTimeout(x.quiet); clearTimeout(x.limit);
      x.limit = setTimeout(finalize, FLUSH); // 手機沒有回應時的保險
      try { x.rec.stop(); } catch (e) { finalize(); }
    }
    function listen(x, SR) {
      var r = new SR();
      r.lang = 'zh-TW'; r.interimResults = true; r.continuous = true;
      r.onresult = function (e) {
        var said = '';
        for (var i = 0; i < e.results.length; i++) said = merge(said, e.results[i][0].transcript);
        if (!said) return;
        if (isNewPart(x.current, said)) { x.heard = merge(x.heard, x.current); x.current = ''; }
        var changed = said !== x.current && merge(x.heard, said) !== x.heard;
        x.current = said;
        if (!changed || x.stopping) return;
        clearTimeout(x.quiet);
        var wait = waitFor(merge(x.heard, x.current));
        phaseS[1](wait === QUIET ? 'wait' : '');
        x.quiet = setTimeout(wrapUp, wait);
      };
      r.onerror = function (e) {
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        if (merge(x.heard, x.current)) { finalize(); return; } // 已聽到內容就照常記帳，不整句丟掉
        fail(ERRORS[e.error] || '語音辨識失敗，沒有記帳');
      };
      r.onend = function () {
        x.heard = merge(x.heard, x.current);
        x.current = '';
        x.rec = null;
        if (x.stopping) { finalize(); return; }
        // 已聽到金額，手機又自己停止收音（結束音效）：直接記帳，不再重開麥克風
        if (x.heard && waitFor(x.heard) === QUIET) { finalize(); return; }
        x.again = setTimeout(function () {
          try { listen(x, SR); } catch (e) { if (x.heard) finalize(); else fail('無法啟動語音辨識'); }
        }, 150);
      };
      x.rec = r;
      r.start();
    }

    function toggle() {
      if (sess.current) { fail('已取消語音記帳'); return; }
      var SR = root.SpeechRecognition || root.webkitSpeechRecognition;
      if (!SR) { fail('這個瀏覽器不支援語音辨識'); return; }
      var x = { heard: '', current: '' };
      sess.current = x;
      x.quiet = setTimeout(function () { fail(ERRORS['no-speech']); }, 5000);
      x.limit = setTimeout(wrapUp, 30000);
      try { listen(x, SR); onS[1](true); } catch (e) { fail('無法啟動語音辨識'); }
    }

    var dark = document.documentElement.classList.contains('dark');
    var line = dark ? '#404040' : '#E6DDD3', fg = dark ? '#F5F5F5' : '#3D3126', soft = dark ? '#A3A3A3' : '#8A7560';
    function tab(label, on, id) {
      return h('button', { type: 'button', 'data-testid': id, 'aria-pressed': voice === on, onClick: function () { choose(on); },
        style: { padding: '6px 12px', borderRadius: '10px', fontSize: '12px', fontWeight: 700, whiteSpace: 'nowrap',
          background: voice === on ? '#7D654D' : 'transparent', color: voice === on ? '#fff' : soft } }, label);
    }
    var switcher = h('div', { ref: row, role: 'group', 'aria-label': '記帳方式', style: { display: 'flex', gap: '2px', padding: '2px', borderRadius: '12px', border: '1px solid ' + line, marginLeft: 'auto', marginRight: '8px' } },
      tab('✍️ 手動', false, 'mode-manual'), tab('🎤 語音', true, 'mode-voice'));
    if (!voice) return switcher;

    var panel = h('div', { 'data-testid': 'voice-panel', style: { position: 'absolute', left: 0, right: 0, bottom: 0, top: topS[0] + 'px', zIndex: 10, background: dark ? '#171717' : '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '18px', padding: '16px', textAlign: 'center' } },
      h('button', { type: 'button', 'data-testid': 'voice-open', onClick: toggle, disabled: busy, 'aria-label': listening ? '取消語音記帳' : '開始語音記帳',
        style: { width: '128px', height: '128px', borderRadius: '999px', fontSize: '52px', color: '#fff', background: listening ? '#E11D48' : '#7D654D', boxShadow: listening ? '0 0 0 14px rgba(225,29,72,.18)' : '0 8px 24px rgba(125,101,77,.35)' } }, '🎤'),
      h('div', { role: 'status', style: { fontSize: '17px', fontWeight: 700, color: fg } }, busy || phase === 'saving' ? '記帳中…' : phase === 'wait' ? '收到金額！要備註請接著說' : listening ? '聆聽中…再點一次取消' : '點麥克風開始語音記帳'),
      h('div', { style: { fontSize: '13px', color: soft, lineHeight: 1.8 } }, '例如：「早餐原味蛋餅30(元)，備註晨間廚房」', h('br'), '說完金額停頓一下就記帳'));
    return h(R.Fragment, null, switcher, panel);
  }

  root.__parseVoice = parse;
  root.__VoiceEntry = VoiceEntry;
  root.__voiceSave = save;
})(typeof window !== 'undefined' ? window : this);
