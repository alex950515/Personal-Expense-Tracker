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
    return { amount: Math.round(best.value * 100) / 100, before: text.slice(0, best.start), after: text.slice(best.end), rest: text.slice(0, best.start) + ' ' + text.slice(best.end) };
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

  function paymentBySound(text, names) {
    var words = names.map(function (n) { return [n, n]; });
    ['現金', '信用卡', '刷卡', '轉帳', '匯款', '街口', '悠遊卡'].forEach(function (alias) {
      PAY_ALIAS.forEach(function (pair) {
        if (!pair[0].test(alias)) return;
        names.forEach(function (n) { if (pair[1].test(n)) words.push([alias, n]); });
      });
    });
    for (var i = 0; i < words.length; i++) {
      var said = soundsLike(text, words[i][0]);
      if (said) return { payment: words[i][1], said: said };
    }
    return null;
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

  // 同音比對用：常用繁體字的拼音（不含聲調），由 pinyin-pro（MIT 授權）產生
  var PINYIN = 'yi一乙已弋刈以亦伊圯夷屹衣佚役抑沂矣迆邑依佾宜怡易咦咿奕姨帟弈疫羿迤倚栘浥益胰偯異痍移翌壹揖椅貽軼逸意溢睪義肄裔詣飴旖漪疑蜴億儀毅誼劓噫憶縊遺頤翳翼臆彝醫鎰繹藝蟻議譯囈懿驛ding丁仃叮盯定訂酊釘頂鼎錠qi七乞企圻岐杞汽迄其奇妻歧泣祁契柒砌祈祇氣耆訖豈起崎悽戚啟棄淇淒畦期棲棋欺琪琦萋祺旗漆綺齊慼槭器憩磧錡蹊臍騎麒鰭nai乃奶氖奈妳耐迺jiu九久臼灸玖究咎疚糾柩赳韭酒救啾就廄揪舅鳩舊liao了料聊僚寥廖嘹寮撩潦暸燎遼療瞭繚er二儿而耳兒洱貳爾餌邇ren人刃仁壬仞任妊忍紉荏衽軔韌飪稔認ru入如汝乳茹辱儒褥嚅孺濡蠕ba八巴叭扒吧把拔爸芭疤捌笆跋靶罷霸壩灞ji几己及乩伋吉肌即圾妓岌忌技汲季芰亟急既洎紀計唧姬屐疾級脊記飢基寄寂悸祭嵇幾戟棘犄集勣嫉戢極楫畸跡麂暨箕際嘰畿瘠稽稷緝冀劑機激璣積輯髻擊擠濟磯績薊覬薺蹟雞鯽譏籍繼饑躋霽羈驥dao刀叨到倒島悼盜搗道裯稻導蹈燾禱diao刁弔叼吊凋彫掉釣貂碉調雕鯛li力立吏利李里例戾俐俚哩娌栗浬狸荔唳梨犁理琍笠粒莉喱痢慄溧蜊裡漓蒞貍厲璃鋰黎曆歷澧罹勵隸癘禮釐離鯉壢瀝麗礪礫醴儷蠣蠡酈欐邐靂籬驪bi匕比必妣庇沘彼俾祕陛婢敝畢荸閉弼愎筆詖賁痺逼鉍嗶幣弊碧裨鄙鼻蔽壁篦斃臂薜避璧蹕襞shi十士尸氏世仕史失市矢石示式豕事侍使始虱室屎屍恃拭拾施是柿食師時舐逝視勢嗜塒弒溼獅筮試詩軾飾實蝕誓奭蝨適駛噬濕螫識釋bu卜不布佈步怖哺捕埠部補鈽誧you又友尤右幼由有佑攸酉侑油囿宥幽柚疣祐悠莠游猶郵猷遊釉鈾誘憂牖魷優黝鼬san三傘散糝xia下匣呷狎俠柙夏峽狹暇煆瑕遐瞎蝦轄霞黠zhang丈仗杖帳張章掌脹幛彰漳漲獐障樟璋賬瘴蟑shang上尚晌商傷裳殤賞觴ya丫牙呀亞押芽軋蚜啞崖涯琊訝氬雅衙鴉鴨壓wan丸汍完宛玩剜挽婉惋晚莞皖腕碗萬頑綰蜿輓豌彎灣fan凡反氾犯帆汎泛返范梵販釩番飯煩墦幡樊範蕃繁繙翻藩礬me么ye也曳冶夜耶頁掖液野腋暍業椰爺葉噎曄謁鄴靨yu于予玉宇羽聿余妤育芋迂盂臾雨俞昱禹禺竽紆郁圄堉娛峪浴圉域庾御敔欲淤雩魚喻寓愉渝腴萸隅馭愚愈榆毓煜瑜瘀虞裕遇逾預嫗漁獄瘉與語慾蝓褕諛餘澦禦覦諭豫嶼燠輿歟癒譽齬鬱籲wang亡尢王妄忘汪往旺枉罔惘望網輞魍wu兀五勿午毋戊伍圬汙污吾吳巫於武物侮屋唔悟捂烏務晤梧無嗚塢蜈寤舞誣誤嫵憮蕪鎢霧騖鵡鼯shao勺少杓芍邵哨捎梢紹稍韶燒qian千欠仟阡前倩虔乾淺牽嵌鈐愆鉗鉛塹搴歉箝遣潛遷錢黔縴謙簽騫譴籤韆cha叉岔剎查差茶插搽詫察kou口叩扣寇釦tu土凸吐禿兔突徒屠荼途菟塗圖酴xi夕兮汐西吸希系昔析矽係洗唏奚席息徙悉惜晞淅烯細習喜晰犀稀翕媳溪僖熙熄蓆蜥隙嘻嬉潟膝歙熹羲錫戲檄禧蟋谿璽繫譆曦犧襲da大打怛答搭達靼瘩褡韃nü女zi子字自孜姊咨姿籽恣玆茲梓淄孳滋紫滓訾資貲漬緇輜諮錙髭齜jie孑介劫戒姐屆杰芥拮界疥皆借桀訐接捷傑揭結街階嗟睫節解詰截碣竭誡潔羯頡藉jue孓抉決玨倔崛掘訣厥絕劂獗鴃噱蕨爵譎蹶覺觼攫cun寸吋存忖村皴xiao小孝肖削哮宵效校消笑崤梟淆逍傚硝詨嘯銷霄曉蕭篠簫瀟囂驍shan山汕刪杉姍疝芟柵珊舢衫扇訕閃陝善跚煽潸擅膳禪縿繕羶贍鱔chuan川舛串穿船釧喘傳gong工廾弓公功共攻汞供肱拱宮恭蚣貢躬鞏龔si巳司四寺死伺似私兕姒泗祀俟思耜斯絲嗣肆飼嘶廝撕駟鷥jin巾今斤近金勁津矜觔晉浸筋進僅禁盡緊瑾儘噤縉錦燼覲謹襟饉gan干甘杆肝坩柑竿疳桿淦敢稈幹感榦趕橄尷贛cai才材采財彩採猜菜裁睬綵蔡踩纔chou丑仇抽臭惆愁稠酬綢儔醜疇籌躊gai丐改垓溉鈣概該賅蓋zhong中仲忠盅重冢衷眾終塚腫種踵鍾鐘feng丰奉封風俸峰烽逢馮楓蜂瘋鳳鋒諷縫豐dan丹旦但疸耽訑啖啗淡蛋單氮彈憚撢誕擔澹膽簞zhi之支止卮只汁旨至吱址志制枝治泜炙直知肢芝芷咫姪峙指祉胝致值祗秩紙脂衹隻執梔痔窒趾智植殖痣蛭稚置輊雉摭滯蜘製誌幟徵摯緻質櫛擲織職躑躓yin尹引印因吟垠姻胤音殷氤茵蚓寅淫陰飲夤慇鄞銀蔭隱霪齦癮yun云允勻孕昀芸紜耘雲慍暈筠運隕氳熨醞韻蘊jing井阱京徑涇荊旌淨莖逕竟晶景痙菁敬睛粳經靖兢境精憬璟靜頸鏡鯨競警驚hu互戶乎囫沍呼弧忽狐虎胡唬惚扈斛瓠壺湖琥瑚葫滬糊蝴濩鵠鬍護kang亢伉扛抗炕康慷糠shen什申伸沈身呻哂甚娠砷神深紳脤莘腎慎蜃滲審嬸瀋pu仆扑朴匍圃埔浦脯莆普菩溥葡僕蒲噗撲鋪樸璞濮瀑曝譜蹼reng仍扔ze仄則笮責嘖擇澤yuan元沅垣怨爰苑冤原員袁院淵媛援湲園圓源猿愿遠鳶緣鴛轅願騵nei內餒liu六柳流琉留硫溜榴遛劉瘤瀏霤餾rong冗戎容茸絨溶榕榮熔蓉融嶸鎔xiong凶兄兇匈洶胸雄熊fen分份吩汾忿氛芬粉紛棻焚墳憤奮糞qie切且妾怯茄挈愜鍥竊gou勾佝狗垢枸苟夠媾搆溝詬鉤雊構遘購hua化划花畫華滑猾話劃嘩樺譁pi匹丕疋皮仳屁批披枇毗疲紕啤埤陴琵痞脾媲睥辟鈹僻劈癖譬闢霹鼙sheng升生昇牲省陞盛笙剩勝甥聖聲賸繩sa卅颯撒薩灑bian卞弁汴釆便扁砭匾貶遍編蝙褊辨鞭邊辮辯變e厄呃扼俄娥峨堊婀訛軛惡愕鄂萼蛾遏餓噩鍔額顎鵝鱷tian天田忝恬畋添甜腆填舔闐fu夫父付弗伕伏孚扶甫咐府彿怫拂斧服芙芣阜附俘氟訃負赴俯浮釜副匐婦涪符紼紱趺傅富幅復腑菔袱鈇腹孵福腐輔撫敷膚蝠複賦頫駙麩縛輻賻覆馥tai太台汰抬胎苔泰跆態臺颱檯薹yao夭爻吆妖杳肴咬姚要窈舀堯搖腰榣瑤遙窯餚謠邀曜藥耀鷂kong孔空倥恐崆控硿chi尺叱斥吃弛池呎赤侈持恥翅蚩匙敕笞豉啻喫飭嗤痴馳墀踟齒熾褫遲癡魑tun屯吞囤豚飩臀huan幻奐宦洹桓患喚換渙煥豢瘓緩寰澴環還鍰歡nian廿年念拈涊唸捻撚碾輦黏攆xin心辛昕欣芯信訢新鋅薪馨釁ge戈各疙咯革個哥格胳鬲割葛隔歌箇膈鉻閣骼擱鴿鎘shou手守收受狩首售授壽綬瘦獸zha扎乍札吒柞炸眨砟紮蚱喳渣詐搾閘榨wen文刎吻抆汶紋紊蚊問雯塭溫聞瘟穩dou斗抖豆枓蚪陡鬥兜脰逗都痘竇fang方仿坊妨防房放枋肪芳倣紡舫訪ri日yue曰月刖岳玥約悅軏越粵閱嶽躍籥鑰mu木母目牟沐牡姆拇牧苜畝募睦墓幕慕暮穆dai歹代呆岱待怠殆玳迨帶袋貸逮戴黛mao毛卯矛泖冒耄茅茂茆帽貿瑁鉚貌髦犛貓懋錨shui水稅睡誰huo火伙或活貨惑夥禍霍擭獲豁穫zhua爪抓撾pian片胼偏篇翩駢騙niu牛妞忸扭紐鈕quan犬全佺券泉畎拳荃圈痊詮蜷銓踡勸權bing丙冰并兵並併秉柄炳病摒稟鉼餅qiu丘囚求泅邱秋酋梂毬球蚯裘鞦鰍zhu主朮朱竹住佇助侏拄杼注竺柱苧株珠祝茱渚硃蛀逐煮筑著蛛註貯誅跦箸銖諸豬駐築燭躅鑄囑矚fa乏伐法砝琺發筏罰閥髮zai仔再在災哉宰栽載ta他它她牠塔塌榻遢遝踏撻蹋獺躂ling令另伶泠昤玲苓凌羚翎聆蛉陵菱鈴零綾領蔆鴒嶺齡櫺靈xian仙先弦秈咸祆限峴啣掀涎現絃舷莧陷閑閒嫌羨腺蜆僩銜銑嫻線賢憲暹縣險餡鮮獻霰鹹蘚纖顯chong充虫沖崇舂憧衝蟲寵ran冉染苒然髯燃ce冊側廁惻測策dong冬咚東峒恫洞凍胴動棟湩董懂鼕ao凹拗敖傲奧媼嗷熬遨懊澳翱聱襖鏖鼇chu出怵杵初畜芻除絀處楮楚褚廚鋤儲歜黜礎雛櫥躇觸齣矗kan刊坎侃看砍崁勘堪戡瞰jia加甲伽夾佳架胛迦家浹痂假戛莢袈傢嫁葭賈鉀嘉價稼駕豭頰bao包抱保胞苞剝豹報堡葆鉋雹飽暴褒褓鮑薄爆寶鑤cong匆囪從淙樅蔥聰叢bei北孛貝卑杯邶陂盃背倍悖狽被備悲揹焙碑蓓輩鋇憊za匝咋砸雜臢ban半伴扳扮阪姅拌板版班舨般絆斑鈑搬頒瘢辦闆瓣hui卉回灰恢虺悔茴迴彗晦喙惠揮蛔匯彙暉會毀詼賄誨慧輝麾蕙諱徽燬燴穢繪ka卡咖喀zhan占佔沾展站斬棧湛盞詹嶄綻戰霑氈輾瞻譫蘸qu去曲劬取屈區娶蛆渠蛐嶇趣璩趨瞿軀麴驅衢齲ke可克刻坷客恪柯科苛蚵棵殼渴軻嗑溘稞窠瞌磕緙蝌課顆髁gu古估谷咕固姑孤沽股故牯罟骨蛄菰詁辜雇鈷鼓僱穀錮鴣轂瞽顧蠱zhao召兆找招沼昭炤釗棹詔照罩肇趙櫂po叵坡珀迫破釙婆粕頗潑鄱魄醱jiao叫交角姣狡郊教皎椒焦窖絞蛟剿勦腳跤較僥嘐酵鉸餃嬌澆膠蕉矯礁鮫繳轎醮嚼驕攪ju句巨局車具居拒拘沮狙侷炬苣倨俱桔疽矩砠掬莒菊距鉅聚跼劇踞駒據橘鋸屨舉遽鞠颶齟懼le叻勒樂wai外歪崴yang央仰羊佯怏泱徉殃洋恙氧烊秧揚陽暘楊煬漾瘍鞅樣養鴦鍚颺癢nu奴努弩怒駑ni尼你妮怩泥倪逆匿旎溺睨暱膩霓擬qiao巧俏峭悄喬愀僑敲誚憔撬橋橇樵鞘瞧鍬竅翹譙蹺zuo左佐作坐昨座祚做ping平乒坪屏枰娉瓶萍評憑hong弘宏泓哄洪紅虹烘訌閎鬨薨鴻轟黌ben本奔苯畚笨wei未危位尾味委威洧為畏胃韋娓桅偽偉偎唯尉帷惟喂圍幃渭猥萎逶微煨痿葦違維慰緯蔚衛諉謂濰薇褽闈餵鮪魏巍mo末抹歿沫茉陌秣莫貊貉寞摸漠麼摩摹模膜墨磨默嬤糢謨蘑驀魔zheng正征怔爭拯政症崢掙猙証睜箏蒸諍鄭整錚證癥min民皿岷抿泯玟敏湣閔愍閩憫di氐地低弟狄底抵邸帝柢牴迪娣砥笛第荻堤棣詆隄蒂嘀嫡滴滌遞敵締諦鏑yong永用佣甬泳俑勇涌邕庸恿湧詠傭蛹雍慵鄘壅擁踴臃ting汀听廷亭庭挺停梃婷艇蜓霆聽廳xuan玄宣炫晅眩軒旋喧渲絢暄煖萱鉉漩諼選璿懸癬gua瓜刮卦呱挂掛寡褂颳wa瓦哇娃挖媧蛙窪襪shuai甩帥衰摔蟀bai白百佰拜柏敗擺襬he禾合何劾呵和河曷紇郃核盍涸盒荷喝訶賀赫閡閤褐頜翮嚇壑闔鶴xue穴血雪靴學薛cheng丞成呈承城乘秤逞程誠稱撐澄橙瞠騁懲diu丟pang乓彷胖旁徬滂螃龐gen亙艮根跟hai亥咳孩害氦海駭骸xiu休朽秀岫咻修羞脩袖嗅溴繡鏽jian件囝奸尖見肩姦建柬兼荐健剪堅揀湔減菅間毽煎筧腱僭漸監箋儉劍澗箭緘賤踐撿縑諫餞檢艱鍵檻濺瞼簡薦鵑繭艦殲鑑鑒鹼韉guang光洸胱逛廣獷lie列劣冽咧洌烈捩裂獵鬣xing刑行形杏邢姓幸性型星倖陘悻硎惺猩腥興醒kuang匡狂劻況框眶筐誑壙曠礦jiang匠江姜降將絳僵槳漿獎蔣薑講醬疆韁tong同彤桐桶統通痛童筒僮慟銅潼瞳xu吁圩戌旭序卹恤洫胥徐栩訏敘勗許酗婿絮虛須煦頊緒蓄需噓墟蓿燸續鬚xiang向享巷庠相香祥廂湘翔象鄉項想詳像餉箱橡襄嚮瓖響饗鑲ming名命明冥茗酩暝銘鳴瞑螟hou后吼侯厚後候逅喉堠猴篌鱟zhen圳枕甽珍貞振朕疹真砧針陣偵幀診斟楨榛甄禎賑箴震鴆縝臻鎮gui圭癸皈軌桂珪鬼規晷貴詭跪瑰閨劊龜檜鮭櫃歸鱖su夙俗素宿速甦粟肅訴酥嗉塑溯穌簌蘇囌duo多朵剁咄舵惰跺躲奪墮綞踱鐸kua夸垮胯誇跨fei妃吠沸肺肥芾非飛匪啡屝扉斐腓菲費痱翡廢誹霏hao好昊浩耗郝毫皓嗥號鄗蒿豪嚎壕濠蠔顥shuo妁朔碩說爍鑠zhai宅窄債寨摘翟齋an安岸按俺案氨庵菴暗銨鞍諳鵪黯zhou州舟肘咒周妯宙帚冑洲紂胄啁晝粥軸週皺縐籀驟mang忙杗芒氓盲茫莽蟒shu戍抒束叔述恕書梳殊倏孰庶淑疏術暑舒菽黍署蜀鼠塾墅漱數樞熟蔬豎樹輸曙橾薯藷屬贖tuo托佗妥拓拖沱陀柝託脫唾跎馱駝橢鴕zao早灶皂蚤造棗遭噪澡燥糟藻譟躁鑿xun旬汛迅巡徇洵殉荀訊訓勛尋巽循詢馴遜潯潠勳蕈壎燻薰醺ci次此刺祠茨瓷疵詞慈磁雌賜辭han汗含旱罕函悍捍涵焊蚶喊寒酣漢銲憾撼翰頷韓鼾瀚pin牝拚品姘拼貧聘嬪蘋顰mi米糸汨泌羋咪弭敉秘迷密覓蜜瞇冪彌糜謎謐麋靡瀰fou缶否lao老牢佬姥烙勞酪嘮撈癆kao考拷烤犒銬靠lei耒肋淚累雷嫘磊擂儡縲蕾壘羸類鐳rou肉柔揉蹂鞣chen臣忱沉辰疢宸晨陳琛趁塵瞋諶櫬襯讖she舌社舍射涉奢捨蛇設赦賒懾攝麝se色嗇瑟澀穡ai艾哀哎唉埃挨捱愛矮隘皚噯曖璦癌礙藹靄heng亨恆哼桁橫衡ning佞寧凝嚀擰濘獰檸fo佛dian佃甸典店玷惦奠殿滇碘鈿電墊澱靛點顛巔癲bo伯帛波泊勃玻亳缽脖舶博渤菠跛搏鈸鉑箔膊駁撥播蔔擘檗簿簸蘗dui兌堆隊碓對mian免沔勉面娩眠偭冕棉湎綿緬澠靦麵leng冷愣楞稜bie別彆癟鱉pan判叛盼畔槃潘盤磐蟠蹣攀pao刨咆庖拋泡炮皰砲匏袍跑luan卵亂孿巒攣灤鑾鸞lin吝拎林淋琳賃凜鄰懍燐璘遴霖磷臨轔藺鱗麟躪keng吭坑阬鏗lü呂侶律旅率氯屢綠膂履慮鋁閭縷褸濾櫚驢jun君均俊軍峻浚郡竣菌鈞雋濬駿gao告杲皋羔高搞槁膏誥稿篙糕縞鎬chui吹炊垂捶陲槌箠錘鎚shun吮舜順瞬chao吵抄炒晁巢朝超鈔嘲潮na吶那哪娜拿納捺鈉kun困坤昆捆崑梱焜琨睏綑髡錕tan坍坦炭探袒貪毯痰嘆碳歎潭談壇曇檀罈譚攤灘癱huai坏徊淮槐踝壞懷zhuang壯妝狀莊裝幢撞樁du妒杜肚度毒堵渡督睹嘟賭獨篤鍍瀆櫝牘犢讀髑蠹黷miao妙杪眇秒苗描渺瞄廟緲藐邈yan妍言奄岩延沿炎兗咽彥研衍唁宴晏胭偃掩淹焉眼堰湮焰硯腌菸郾雁煙厭嫣演筵醃燕燄諺閻檐縯顏嚥簷嚴儼贗鼴巖饜驗艷魘鹽釅豔song宋忪松悚送崧淞訟嵩頌誦慫聳鬆ga尬嘎噶niao尿鳥裊嬝cen岑涔chuang床創窗愴瘡闖nong弄農儂噥濃膿穠kuai快塊筷儈膾wo我沃臥倭喔握渥渦萵斡窩蝸齷che扯坼掣徹撤澈zhe折者哲浙這蜇摺輒蔗赭遮褶謫轍鷓tou投偷透骰頭geng更庚哽埂耕耿梗賡羹gang杠肛岡缸剛崗釭港槓綱鋼mei每沒妹枚沬玫昧眉美袂梅莓媚媒寐湄楣煤霉魅鎂黴sha沙砂紗殺莎傻廈煞裟霎鯊qin沁芹侵秦欽琴覃勤禽寢嶔撳噙擒親pei沛佩呸胚珮配培陪裴賠轡dun沌盹盾惇敦鈍遁頓墩噸燉蹲躉hang沆杭航zhuo灼卓拙斫茁捉桌酌啄涿琢濁擢濯鐲nan男南赧喃楠難huang肓恍皇晃荒凰徨惶湟隍黃幌慌煌遑篁蝗璜磺謊簧韹liang良兩亮倆梁涼晾量粱樑諒輛糧魎zou走奏陬揍鄒鄹zu足卒阻俎祖租族組詛鏃xie邪些協卸泄洩屑挾脅偕斜械紲楔歇榭勰寫鞋懈諧燮褻謝邂擷瀉蠍蟹攜bang邦蚌梆傍棒綁榜膀磅幫謗鎊ruan阮軟guai乖怪拐枴lai來徠萊睞賴瀨癩籟tiao佻挑迢條眺窕覜跳蜩鯈lun侖倫崙掄淪綸論輪shua刷耍juan卷倦娟捐涓狷捲眷絹鐫zui咀最罪嘴醉蕞nao呶惱瑙腦撓鬧蟯鐃ne呢訥la垃拉剌啦喇辣臘邋蠟meng孟虻猛萌盟夢艋蒙蜢甍錳濛朦檬懵矇zong宗棕傯粽綜總縱蹤鬃guan官冠倌貫棺琯慣管盥館關灌鰥罐觀鸛lian帘連廉楝煉奩漣憐練蓮濂斂殮聯臉鍊簾鏈瀲鐮鰱戀tie帖貼餮鐵pa帕怕杷爬趴耙啪琶葩tang帑倘唐堂淌棠湯塘搪瑭膛趟躺燙糖螳醣鏜儻qiang戕羌強腔嗆搶槍彊檣牆繈薔鎗鏘suo所唆娑索梭嗦瑣蓑簑縮鎖peng抨朋砰捧烹彭棚碰硼澎蓬踫膨篷鵬pai拍派俳徘排湃牌箄chai拆柴豺釵儕chang昌長倀倡唱娼常徜悵猖場敞萇腸嘗嫦暢廠氅償嚐鯧ang昂盎骯hun昏婚混渾琿葷魂餛guo果國猓郭堝聒過幗摑裹槨蟈鍋de的得德qiong穹窮瓊zhun肫准準諄ken肯啃墾懇biao表婊彪標膘錶鏢鰾鑣ying迎映盈英郢硬塋楹瑛熒影瑩嬴穎縈螢嬰應營膺瀛蠅嚶罌贏櫻瓔鶯纓鷹鸚men門們捫悶燜懣a阿啊zhui隹追惴椎綴墜錐贅qing青卿情氫清頃晴傾蜻輕慶請磬擎檠罄鯖cu促粗醋簇蹙蹴ti剃剔悌涕屜惕梯逖啼提替緹踢銻蹄嚏題體kei剋que卻缺雀榷確瘸闋闕鵲ha哈蛤zan咱偺暫簪贊鏨瓚讚mie咩滅蔑篾kui奎盔傀喟揆逵愧葵匱睽魁潰窺虧簣餽夔hen很恨狠痕zen怎qia恰洽zhuai拽kuo括蛞廓闊擴shuan拴閂栓涮chun春唇純淳脣醇鶉蠢mou某眸謀繆ku枯苦哭庫楛窟酷骷褲duan段短端緞鍛斷luo洛珞絡落詻漯犖裸雒駱螺羅鏍儸騾囉玀蘿邏籮鑼beng泵甭迸崩繃蹦tao洮套桃討逃啕掏淘陶萄滔絛濤檮韜饕jiong炯迥窘pen盆噴zhuan耑專僎撰篆磚賺轉顓囀ruo若弱偌篛鶸nüe虐瘧die迭爹喋絰耋跌牒碟蝶諜疊lang郎朗浪狼琅廊榔瑯螂lou陋婁嘍摟漏樓瘺簍螻鏤髏cang倉傖滄蒼艙藏pou剖裒cuo厝挫措嵯搓撮磋銼錯蹉sou叟搜嗾嗽蒐艘擻餿藪颼yo唷喲o哦噢mai埋脈麥買賣邁霾zang奘葬臧贓臟髒niang娘孃釀sun孫筍飧損榫蓀man屘曼幔慢滿漫蔓瞞縵鏝饅鰻蠻en恩nie捏涅臬聶鎳孽囁齧躡鑷nuo挪諾懦糯shai晒篩曬sang桑喪嗓te特慝teng疼滕謄藤騰籐sui祟隋歲睢碎綏遂誶隧隨燧穗雖邃髓weng翁嗡蓊甕cui脆崔悴淬萃催瘁摧粹翠璀neng能cao草曹嘈漕槽操糙tui退推蛻腿褪頹ma馬麻嗎媽痲痳嘛瑪碼罵螞蟆ou偶嘔歐毆耦甌藕鷗can參殘慚慘餐燦璨蠶chuo啜綽輟戳齪lan婪嵐濫闌藍懶攔瀾籃襤斕欄爛蘭覽籣攬欖纜bin彬賓儐頻濱豳檳殯臏瀕繽鬢nin您lüe掠略sao掃嫂搔繅騷kuan梡款寬髖shuang爽塽霜雙孀chan產孱剷摻嬋潺諂澶毚蟬儳蟾鏟巉懺攙闡纏羼顫讒饞piao票剽嫖漂瓢瞟縹飄驃gun袞棍滾輥鯀lu陸鹵鹿僇碌祿虜賂路滷戮魯擄盧穋錄嚕廬櫓瀘麓爐臚蘆露鑪鷺顱鱸kai凱剴慨愒揩開愾愷楷zun尊撙樽遵chuai揣踹ceng曾層sen森cou湊輳tuan湍團糰suan痠算蒜酸deng登等凳嶝鄧燈瞪磴蹬gei給run閏潤long隆龍窿壟攏隴嚨朧瓏矓籠聾hei黑嗨嘿ng嗯sai塞腮賽鰓re惹熱nuan暖rui瑞睿銳蕊dang當儅噹擋蕩檔盪襠黨鐺讜qun群裙zei賊seng僧nen嫩pie撇瞥zeng增憎繒贈rao嬈橈擾繞饒cuan篡竄爨nou耨ca擦miu謬rang嚷壤攘瓤禳讓zuan纂鑽nang曩囊';
  var SOUND = {};
  PINYIN.replace(/([a-zü]+)([^a-zü]+)/g, function (_, py, chars) {
    for (var i = 0; i < chars.length; i++) SOUND[chars.charAt(i)] = py;
  });
  SOUND['車'] = 'che';

  // 在 text 裡找跟 word 讀音相同的一段，找到就回傳那一段文字
  function soundsLike(text, word) {
    if (word.length < 2 || !word.split('').every(function (c) { return SOUND[c]; })) return null;
    for (var i = 0; i + word.length <= text.length; i++) {
      var same = true;
      for (var j = 0; j < word.length && same; j++) same = SOUND[text.charAt(i + j)] === SOUND[word.charAt(j)];
      if (same) return text.substr(i, word.length);
    }
    return null;
  }

  function findCategory(text, cats, typeHint, found) {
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
    // 2. 分類名稱被聽成同音字
    for (i = 0; i < byLength.length; i++) {
      if (byLength[i].sub === '其他') continue;
      var names = byLength[i].sub.split(/[\/、]/);
      for (j = 0; j < names.length; j++) {
        var said = soundsLike(text, names[j]);
        if (said) { found.said = said; return byLength[i]; }
      }
    }
    // 3. 常見詞彙
    for (i = 0; i < HINTS.length; i++) {
      if (!HINTS[i][0].test(text)) continue;
      hit = pool.filter(function (c) { return HINTS[i][1].test(c.sub); })[0];
      if (hit) return hit;
    }
    // 4. 常見詞彙被聽成同音字
    for (i = 0; i < HINTS.length; i++) {
      var heardWord = HINTS[i][0].source.split('|').some(function (w) { return soundsLike(text, w); });
      if (!heardWord) continue;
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
    var note = '', memo = text.match(/(?:[備备被倍]\s*[註注住]|附\s*[註注]|備忘錄?)(?:是|為|寫)?[\s:：]*(.*)$/);
    if (memo) { note = memo[1].trim().slice(0, 100); text = text.slice(0, memo.index).trim(); }
    // 「備註」被聽成其他同音字（只認金額數字後面的，避免誤判項目名稱）
    if (!memo) {
      for (var q = 1; q + 1 < text.length; q++) {
        var first = SOUND[text.charAt(q)], second = SOUND[text.charAt(q + 1)];
        if (first === 'bei' && text.charAt(q) !== '杯' && (second === 'zhu' || second === 'zu') && /[\d元塊十百]/.test(text.slice(0, q))) {
          note = text.slice(q + 2).replace(/^[\s:：]+/, '').trim().slice(0, 100);
          text = text.slice(0, q).trim();
          break;
        }
      }
    }
    var d = takeDate(text, opts.today);
    var p = takePayment(d.rest, opts.payments || []);
    var a = takeAmount(p.rest);
    // 金額後面的付款方式：聽錯成同音字也認得；沒設定的付款方式放進備註
    var tail = (a.after || '').trim();
    if (!p.payment && tail) {
      var heardPay = paymentBySound(tail, opts.payments || []);
      if (heardPay) {
        p.payment = heardPay.payment;
        a.rest = a.before + ' ' + tail.replace(heardPay.said, ' ');
      } else if (/銀行|郵局|卡$|pay|支付|錢包/i.test(tail)) {
        note = (tail + ' ' + note).trim().slice(0, 100);
        a.rest = a.before;
      }
    }
    var income = /薪水|薪資|收入|獎金|利息|退款|退稅|中獎|入帳|賺|收到|零用錢/.test(text);
    var found = {};
    var category = findCategory(a.rest, opts.categories || [], income ? 'income' : null, found);
    var rest = found.said ? a.rest.replace(found.said, ' ') : a.rest;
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

  // 接起分段辨識結果；部分手機回傳的是累積句子，避免重複
  function merge(a, b) {
    if (!a) return b;
    if (b.indexOf(a) === 0) return b;
    return a + (/\d$/.test(a) && /^\d/.test(b) ? ' ' : '') + b;
  }

  var ERRORS = {
    'not-allowed': '麥克風權限被拒絕，請到瀏覽器的網站設定開啟',
    'service-not-allowed': '這個瀏覽器或桌面版不能使用語音辨識',
    'language-not-supported': '這個瀏覽器不支援中文語音辨識',
    'audio-capture': '找不到可用的麥克風',
    'network': '語音辨識需要網路，目前連不上',
    'no-speech': '沒有聽到聲音，沒有記帳'
  };

  var SAVE_WAIT = 300;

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
    return new Promise(function (resolve) {
      var shown = false;
      function finishUI(message) {
        if (shown) return;
        shown = true; clearTimeout(timer); ctx.toast(message); ctx.close(); resolve();
      }
      var timer = setTimeout(function () { finishUI(done); }, SAVE_WAIT);
      write.then(
        function () { finishUI(done); },
        function (e) {
          clearTimeout(timer);
          ctx.toast('儲存失敗：' + e.message);
          shown = true; resolve();
          // 失敗訊息可能晚於「已記帳」出現
        });
    });
  }

  function VoiceEntry(props) {
    var R = root.React, h = R.createElement;
    var onS = R.useState(false), listening = onS[0];
    var busyS = R.useState(false), busy = busyS[0];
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
        if (x.rec) { x.rec.onresult = x.rec.onerror = x.rec.onend = x.rec.onspeechstart = x.rec.onspeechend = x.rec.onaudioend = null; try { x.rec.abort(); } catch (e) {} }
      }
      onS[1](false);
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

    // 一次只記一筆：開口講過話就只聽這一段；還沒開口瀏覽器就自己結束時才重新收音
    var DONE = 800, MORE = 2500; // 講完 0.8 秒就記；還缺金額或備註內容時多等一下
    var MEMO = /[備备被倍]\s*[註注住]|附\s*[註注]|備忘/;
    function waitFor(text) { return complete(text) ? DONE : MORE; }
    function complete(text) {
      var now = latest.current;
      var got = parse(text, { today: now.today, categories: now.categories, payments: now.payments });
      var memoEmpty = /(?:[備备被倍]\s*[註注住])(?:是|為|寫)?[\s,，:：]*$/.test(text);
      return !!got.amount && !memoEmpty;
    }
    function listen(x, SR) {
      var r = new SR();
      r.lang = 'zh-TW'; r.interimResults = true; r.continuous = true;
      r.onspeechstart = function () { x.spoke = true; };
      r.onresult = function (e) {
        var said = '', fin = e.results.length > 0;
        for (var i = 0; i < e.results.length; i++) {
          said = merge(said, e.results[i][0].transcript);
          // 有些安卓手機會把暫定結果標成定稿，但信心值是 0
          if (!e.results[i].isFinal || e.results[i][0].confidence === 0) fin = false;
        }
        // 手機有時最後回傳空白，或定稿把備註整段弄丟：保留先前聽到的
        if (!said.trim() || (MEMO.test(x.current) && !MEMO.test(said) && said.length < x.current.length)) said = x.current;
        var changed = said !== x.current && merge(x.heard, said) !== x.heard;
        x.current = said;
        // 定稿不代表講完（後面可能還有備註），一律等一小段沒有新內容
        var settled = fin && !x.fin;
        x.fin = fin;
        if (!changed && !settled) return;
        clearTimeout(x.quiet);
        x.quiet = setTimeout(finalize, waitFor(merge(x.heard, said)));
      };
      r.onerror = function (e) {
        if (e.error === 'no-speech' || e.error === 'aborted') return;
        if (merge(x.heard, x.current)) { finalize(); return; } // 已聽到內容就照樣記帳
        fail(ERRORS[e.error] || '語音辨識失敗，沒有記帳');
      };
      r.onend = function () {
        x.heard = merge(x.heard, x.current);
        x.current = '';
        if (x.heard) { finalize(); return; }
        if (x.spoke) { fail('沒聽清楚，沒有記帳，請再點一次麥克風'); return; }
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
      x.quiet = setTimeout(function () { fail(ERRORS['no-speech']); }, 10000);
      x.limit = setTimeout(finalize, 30000);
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
      h('div', { role: 'status', style: { fontSize: '17px', fontWeight: 700, color: fg } }, busy ? '記帳中…' : listening ? '聆聽中…再點一次取消' : '點麥克風開始語音記帳'),
      h('div', { style: { fontSize: '13px', color: soft, lineHeight: 1.8 } }, '例如：「早餐原味蛋餅30(元)，備註晨間廚房」', h('br'), '講完自動記帳'));
    return h(R.Fragment, null, switcher, panel);
  }

  root.__parseVoice = parse;
  root.__VoiceEntry = VoiceEntry;
  root.__voiceSave = save;
})(typeof window !== 'undefined' ? window : this);
