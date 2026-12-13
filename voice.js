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

  // 讀音表（常用字；捲舌與前後鼻音視為相同），用來比對語音聽錯的同音字
  var SOUND_TABLE = 'a阿啊|ai艾哀哎唉埃挨捱愛矮隘閡皚噯曖璦癌礙藹靄|an安岸昂按俺案氨盎庵菴暗銨骯鞍諳鵪黯|ao凹拗敖傲奧媼嗷熬遨懊澳翱聱襖鏖鼇|ba八巴叭扒吧把拔爸芭疤捌笆耙跋靶罷霸壩灞|bai白百佰拜柏敗擘擺襬|ban半伴扳扮邦阪姅拌板版班舨般蚌梆絆傍斑棒鈑搬綁頒榜膀瘢磅辦幫謗闆鎊瓣|bao包抱保胞苞豹報堡葆鉋雹飽暴褒褓鮑薄爆寶鑤|bei北孛貝卑杯邶陂盃背倍悖狽被備悲揹焙碑蓓輩鋇憊|ben本奔泵甭苯畚迸崩笨繃蹦|bi匕比必妣庇沘彼俾陛婢敝畢荸閉弼愎筆詖賁痺逼鉍嗶幣弊碧箄裨鄙鼻蔽壁篦斃臂薜避璧蹕襞|bian卞弁汴釆便扁砭匾貶遍編蝙褊辨鞭邊辮辯變|biao杓表婊彪標膘錶鏢驃鰾鑣|bie別彆癟鱉|bin丙冰并兵並併秉柄炳病彬摒稟賓鉼餅儐濱豳檳殯臏瀕繽鬢|bo卜伯帛波勃玻亳剝缽脖舶博渤菠跛搏鈸鉑箔膊駁撥播蔔檗簸蘗|bu不布佈步怖哺捕埠部補鈽誧簿|ca叉岔查差茶插搽詫察擦|cai才材拆采柴豺財彩採猜釵菜裁睬綵蔡踩儕齜纔|can昌倀倡倉參唱娼常徜悵猖產傖場孱敞殘萇剷滄腸嘗嫦慚慘摻暢蒼嬋廠潺諂氅澶艙餐償嚐毚燦璨禪藏蟬儳蟾鏟鯧巉懺攙闡纏羼顫蠶讒饞|cao吵抄炒晁草巢曹朝超鈔勦嘈漕嘲槽潮操糙|ce冊扯車坼側廁惻掣測策徹撤澈|cen丞成臣呈岑忱沉辰承城疢乘宸涔秤晨逞陳曾琛程趁誠塵稱層撐澄瞋橙瞠縝諶騁懲櫬襯讖|ci尺叱斥吃弛次此池伺呎赤侈刺持恥祠翅茨蚩敕瓷疵笞啻喫詞飭嗤慈痴馳磁雌墀賜踟齒熾褫遲癡辭魑|cong充匆虫囪沖崇從淙舂憧樅蔥衝聰叢蟲寵|cou丑仇抽臭惆湊愁稠酬綢裯儔輳醜疇籌躊|cu出怵杵初促畜芻除粗絀處楮楚褚廚醋鋤儲歜簇黜礎蹙雛櫥躇蹴觸齣矗|cuai啜揣踹|cuan川舛串床穿船釧創喘窗傳愴幢瘡篡竄闖爨|cui吹炊垂脆崔悴淬捶椎萃陲催瘁摧槌粹翠璀箠錘鎚|cun寸吋存忖村春唇純淳脣皴醇鶉蠢|cuo厝挫措嵯搓綽撮磋輟銼錯蹉戳齪|da大打怛答搭達靼瘩褡躂韃|dai歹代呆岱待怠殆玳迨帶袋貸逮戴黛|dan丹旦但疸耽啖啗淡蛋單氮當儅彈憚撢誕噹擋擔澹蕩檔盪膽簞襠黨鐺讜|dao刀叨到倒島悼盜搗道稻導蹈燾禱|de的得德|den登等凳嶝鄧燈瞪磴蹬|di氐地低弟狄底抵邸帝柢牴迪娣砥笛第荻堤棣詆隄蒂嘀嫡滴滌翟遞敵締諦鏑|dian佃甸典店玷惦奠殿滇碘電墊澱靛點顛巔癲|diao刁弔叼吊凋彫掉釣貂碉調雕鯛|die迭爹喋絰耋跌牒碟蝶諜疊|din丁仃叮盯定訂酊釘頂鼎錠|diu丟|dong冬咚東峒恫洞凍胴動棟湩董懂鼕|dou斗抖豆枓蚪陡鬥兜脰逗都痘竇|du妒杜肚度毒堵渡督睹嘟賭獨篤鍍瀆櫝牘犢讀髑蠹黷|duan段耑短端緞鍛斷|dui兌堆隊碓對|dun囤沌盹盾惇敦鈍遁頓墩噸燉蹲躉|duo多朵剁咄舵惰跺躲奪墮綞踱鐸|e厄呃扼俄娥峨堊婀訛軛惡愕鄂萼蛾詻遏餓噩鍔額顎鵝鱷|en恩|er二儿而耳兒洱貳爾餌邇|fa乏伐法砝琺發筏罰閥髮醱|fan凡反方氾犯仿帆汎坊妨防房放枋泛肪芳返范倣紡舫梵訪販釩番飯煩墦幡樊範蕃繁繙翻藩礬|fei妃吠沸肺肥芾非飛匪啡屝扉斐腓菲費痱翡廢誹霏|fen丰分份吩汾奉忿氛芬封風俸峰粉紛烽逢棻焚馮楓蜂瘋鳳墳憤鋒奮諷糞縫豐|fou缶否|fu夫父付弗伕伏佛孚扶甫咐府彿怫拂斧服芙芣阜附俘氟訃負赴俯浮釜副匐婦涪符紼紱趺傅富幅復腑菔袱鈇腹孵福腐輔撫敷膚蝠複賦頫駙麩縛輻賻覆馥|ga伽尬呷嘎噶|gai丐改垓溉鈣概該賅蓋|gan干甘杆杠肝肛坩岡柑竿缸剛疳崗桿淦釭敢港稈幹感槓榦綱趕橄鋼尷贛|gao告杲皋羔高搞槁膏誥稿篙糕縞|ge戈各疙咯革個哥格胳鬲割葛隔歌箇膈鉻閣閤骼擱鴿|gei給|gen亙艮更庚哽埂根耕耿梗跟賡羹|gong工廾弓公功共攻汞供肱拱宮恭蚣貢躬鞏龔|gou勾佝狗垢枸苟夠媾搆溝詬鉤雊構遘購|gu古估谷咕呱固姑孤沽股故牯罟骨蛄菰詁辜雇鈷鼓僱穀錮鴣轂瞽顧蠱|gua瓜刮卦挂掛聒寡褂颳|guai乖怪拐枴摑|guan光官冠洸倌胱莞貫逛棺琯慣管廣盥館獷關灌鰥罐觀鸛|gui圭癸皈軌桂珪鬼規傀晷貴詭跪匱瑰閨劊龜檜鮭櫃歸鱖|gun袞棍滾輥鯀|guo果國猓郭堝過幗裹槨蟈鍋|ha哈蛤|hai亥孩害氦海嗨駭骸還|han汗含旱沆罕函杭悍捍航涵焊蚶喊寒酣漢銲憾撼翰頷韓鼾瀚|hao好昊浩耗郝毫皓嗥號貉鄗蒿豪嚎壕濠鎬蠔顥|he禾合何劾呵和河曷紇郃核盍涸盒荷蚵喝訶賀赫褐頜翮壑闔鶴|hei黑嘿|hen亨很恨恆狠哼桁痕橫衡|hong弘宏泓哄洪紅虹烘訌閎鬨薨鴻轟黌|hou后吼侯厚後候逅喉堠猴篌鱟|hu互戶乎囫沍呼弧忽狐虎胡唬惚扈斛瓠壺湖琥楛瑚葫滬糊蝴鵠鬍護|hua化划花畫華滑猾話劃嘩樺譁|huai坏徊淮槐踝壞懷|huan幻肓奐宦恍洹皇晃桓荒凰患喚徨惶換渙湟隍黃幌慌煌煥豢遑瘓篁緩蝗寰澴璜環磺謊鍰簧韹歡|hui卉回灰恢虺悔茴迴彗晦喙惠揮蛔匯彙暉會毀詼賄誨慧輝麾蕙諱徽燬燴穢繪|hun昏婚梡混渾琿葷魂餛|huo火伙或活貨惑夥禍霍濩獲豁穫|ji几己及乩伋吉肌即圾妓岌忌技汲季芰亟急既洎紀計唧姬屐疾級脊記飢基寄寂悸祭嵇幾戟棘犄集勣嫉戢極楫畸跡麂暨箕際嘰畿瘠稽稷緝冀劑機激璣積輯髻擊擠濟磯績薊覬藉薺蹟雞譏籍繼饑躋霽羈驥|jia加甲夾佳架胛茄迦家浹痂假戛莢袈傢嫁葭賈鉀嘉價稼駕豭頰|jian件匠囝奸尖江見肩姜姦建柬降兼荐健剪堅將揀湔減絳菅間毽煎筧腱僭漸監箋僵儉劍槳漿澗獎箭緘蔣賤踐彊撿縑諫餞檢艱薑講鍵濺瞼簡薦醬疆繭艦殲鑑鑒韁鹼韉|jiao叫交角姣狡郊教皎椒焦窖絞蛟剿腳跤較僥酵鉸餃嬌澆膠蕉矯礁鮫繳轎醮驕攪|jie孑介劫戒姐屆杰芥拮界疥皆借桀訐接捷傑揭結街階嗟睫節解詰截碣竭誡潔羯|jin巾井今斤阱京近金勁津矜觔徑晉涇浸荊旌淨莖逕竟晶景痙筋菁進僅敬睛禁粳經靖兢境盡精緊憬瑾儘噤璟縉錦靜頸燼覲謹襟鏡饉鯨競警驚|jiong炯迥窘|jiu九久臼灸玖究咎疚糾柩赳韭酒救啾就廄揪舅鳩舊|ju句巨局具咀居拒拘沮狙侷炬苣倨俱桔疽矩砠掬莒菊距鉅聚跼劇踞駒據橘鋸屨舉遽鞠颶齟懼|juan卷倦娟捐涓狷捲眷絹雋鵑鐫|jue孓抉決玨倔崛掘訣厥絕劂獗鴃噱蕨爵譎蹶嚼覺觼攫|jun君均俊軍峻浚郡竣菌鈞濬駿|ka卡咖喀|kai凱剴慨愒揩開愾愷楷|kan亢刊伉扛坎抗侃炕看砍崁勘康堪戡慷瞰糠檻|kao考拷烤犒銬靠|ke可克刻坷剋咳客恪柯科苛棵殼渴軻嗑溘稞窠瞌磕緙蝌課顆髁|ken吭坑阬肯啃墾懇鏗齦|kong孔空倥恐崆控硿|kou口叩扣寇釦|ku枯苦哭庫窟酷骷褲|kua夸垮胯誇跨|kuai快塊筷儈膾|kuan匡狂劻況框眶款筐誑寬壙曠礦髖|kui奎盔喟揆逵愧葵睽魁潰窺虧簣餽夔|kun困坤昆捆崑梱焜琨睏綑髡錕|kuo括蛞廓闊擴|la垃拉剌啦喇辣臘邋蠟|lai來徠萊睞賴瀨癩籟|lan郎朗浪狼婪琅嵐廊榔瑯螂濫闌藍懶攔瀾籃襤斕欄爛蘭覽籣攬欖纜|lao老牢佬姥烙勞酪嘮撈潦癆|le了叻肋樂|lei耒勒淚累雷嫘磊擂儡縲蕾壘羸類鐳|len冷愣楞稜|li力立吏利李里例戾俐俚哩娌栗浬狸荔唳梨犁理琍笠粒莉喱痢慄溧蜊裡漓蒞貍厲璃鋰黎曆歷澧罹勵隸癘禮釐鎘離鯉壢瀝麗礪礫醴儷蠣蠡酈欐邐靂籬驪|lia倆|lian良兩帘亮梁涼連晾量廉楝煉粱奩漣憐樑練蓮諒輛濂斂殮聯臉鍊糧魎簾鏈瀲鐮鰱戀|liao料聊僚寥廖嘹寮撩暸燎遼療瞭繚|lie列劣冽咧洌烈捩裂獵鬣|lin令另伶吝拎林泠昤玲苓凌淋羚翎聆蛉陵琳菱痳賃鈴零綾領凜蔆鄰懍燐璘遴霖鴒嶺磷臨轔藺齡櫺鱗麟靈躪|liu六柳流琉留硫溜榴遛劉瘤瀏霤餾|long隆龍窿壟攏隴嚨朧瓏矓籠聾|lou陋婁嘍摟漏樓瘺簍螻鏤髏|lu陸鹵鹿僇碌祿虜賂路滷戮魯擄盧穋錄嚕廬櫓瀘麓爐臚蘆露鑪鷺顱鱸|luan卵亂孿巒攣灤鑾鸞|lun侖倫崙掄淪綸論輪|luo洛珞絡落漯犖裸雒駱螺羅鏍儸騾囉玀蘿邏籮鑼|lv呂侶律旅率氯屢綠膂履慮鋁閭縷褸濾櫚驢|lve掠略|ma馬麻嗎媽痲嘛瑪碼罵螞嬤蟆|mai埋脈麥買賣邁霾|man忙杗芒氓盲屘茫曼莽幔慢滿漫蔓瞞縵蟒鏝饅鰻蠻|mao毛卯矛泖冒耄茅茂茆帽貿瑁鉚貌髦犛貓懋錨|me么麼|mei每沒妹枚沬玫昧眉美袂梅莓媚媒寐湄楣煤霉魅鎂黴|men孟門虻們捫猛悶萌盟夢艋蒙蜢燜甍錳濛懣朦檬懵矇|mi米糸汨泌羋咪弭敉祕秘迷密覓蜜瞇冪彌糜謎謐麋靡瀰|mian免沔勉面娩眠偭冕棉湎綿緬澠麵|miao妙杪眇秒苗描渺瞄廟緲藐邈|mie咩滅蔑篾|min民皿名命岷抿明泯冥茗敏湣閔愍酩暝銘閩鳴憫瞑螟|miu謬|mo末抹歿沫茉陌秣莫貊寞摸漠摩摹模膜墨磨默糢謨蘑驀魔|mou牟某眸謀繆|mu木母目沐牡姆拇牧苜畝募睦墓幕慕暮穆|n嗯|na吶那哪娜拿納捺鈉|nai乃奶氖奈耐迺|nan男南赧喃楠難曩囊|nao呶惱瑙腦撓鬧蟯鐃|ne呢訥|nei內餒|nen能嫩|ni尼你妮妳怩泥倪逆匿旎溺睨暱膩霓擬|nian廿年念拈娘涊唸捻撚碾輦黏攆孃釀|niao尿鳥裊嬝|nie捏涅臬聶鎳孽囁齧躡鑷|nin佞苧您寧凝嚀擰濘獰檸|niu牛妞忸扭紐鈕|nong弄農儂噥濃膿穠|nou耨|nu奴努弩怒駑|nuan暖煖|nuo挪諾懦糯|nv女|nve虐瘧|o哦喔噢|ou偶嘔歐毆耦甌藕鷗|pa帕怕杷爬趴啪琶葩|pai拍派俳徘排湃牌|pan乓判彷拚叛盼胖旁畔徬滂槃潘盤磐螃蟠蹣龐攀|pao刨咆庖拋泡炮皰砲匏袍跑|pei沛佩呸胚珮配培陪裴賠轡|pen抨朋盆砰捧烹彭棚碰硼噴澎蓬踫膨篷鵬|pi匹丕疋皮仳屁批披枇毗疲紕啤埤陴琵痞脾媲睥辟鈹僻劈癖譬闢霹鼙|pian片胼偏篇翩駢騙|piao票剽嫖漂瓢瞟縹飄|pie撇瞥|pin平乒牝坪品姘屏拼枰娉瓶貧萍評聘憑頻嬪蘋顰|po叵坡泊珀迫破釙婆粕頗潑鄱魄|pou剖裒|pu仆扑朴匍圃埔浦脯莆普菩溥葡僕蒲噗撲鋪樸璞濮瀑曝譜蹼|qi七乞企圻岐杞汽迄其奇妻歧泣祁俟契柒砌祈祇氣耆訖豈起崎悽戚啟棄淇淒畦期棲棋欺琪琦萋祺旗漆綺齊慼槭器憩磧錡蹊臍騎麒鰭|qia恰洽|qian千欠仟阡戕羌前倩虔乾強淺牽嵌腔鈐嗆愆搶鉗鉛塹搴槍歉箝遣潛遷錢黔檣牆縴繈薔謙鎗簽鏘騫譴籤韆|qiao巧俏峭悄喬愀僑敲誚憔撬橋橇樵鞘瞧鍬竅翹譙蹺|qie切且妾怯挈愜鍥竊|qin沁芹青侵卿秦情氫清頃晴欽琴傾勤禽寢蜻輕嶔慶撳請噙擒磬親擎檠罄|qiong穹窮瓊|qiu丘囚求泅邱秋酋梂毬球蚯裘鞦鰍|qu去曲劬取屈區娶蛆渠蛐嶇趣璩趨瞿軀麴驅衢齲|quan犬全佺券泉畎拳荃圈痊詮蜷銓踡勸權|que卻缺雀榷確瘸闋闕鵲|qun群裙|ran冉染苒然髯燃嚷壤攘瓤禳讓|rao嬈橈擾繞饒|re惹熱|ren人刃仁仍壬仞扔任妊忍紉荏衽軔韌飪稔認|ri日|rong冗戎容茸絨溶榕榮熔蓉融嶸鎔|rou肉柔揉蹂鞣|ru入如汝乳茹辱儒褥嚅孺濡燸蠕|ruan阮軟|rui瑞睿銳蕊|run閏潤|ruo若弱偌篛鶸|sa卅沙剎砂紗殺莎傻廈煞裟颯撒霎薩鯊灑|sai晒塞腮篩賽鰓曬|san三上山汕刪杉姍尚疝芟柵珊舢衫扇晌桑訕閃陝商傘喪散善跚傷嗓煽裳殤潸賞擅膳糝縿繕觴羶贍鱔|sao勺少芍邵哨捎掃梢紹稍嫂搔韶燒繅騷|se舌色社舍射涉奢捨蛇設赦嗇瑟賒歙澀穡懾攝麝|sen什升生申伸沈身呻昇哂牲甚省娠砷神陞深盛笙紳脤莘剩勝森甥腎慎聖蜃僧滲審聲賸嬸瀋繩|si十士尸巳氏世仕司史四失市矢石示寺式死似私豕事侍使兕始姒泗祀虱室屎屍思恃拭拾施是柿食師時舐匙耜豉逝斯絲視勢嗜嗣塒弒溼獅筮肆試詩軾飼飾實蝕誓嘶奭廝撕蝨適駟駛噬濕螫識釋鷥|song宋忪松悚送崧淞訟嵩頌誦慫聳鬆|sou手守收受狩首叟售授搜嗾嗽壽綬蒐瘦艘擻餿獸藪颼|su朮夙戍抒束叔俗述恕書梳殊素倏孰宿庶淑疏術速暑甦粟肅舒菽訴酥黍嗉塑溯署蜀鼠塾墅漱數樞熟蔬豎樹穌輸曙橾簌薯藷蘇屬贖囌|sua刷耍|suai甩帥衰摔蟀|suan拴閂栓涮爽痠塽算蒜酸霜雙孀|sui水祟稅隋歲睢碎綏遂睡誰誶隧隨燧穗雖邃髓|sun吮孫筍舜順飧損榫蓀瞬|suo妁所唆娑朔索梭嗦瑣碩蓑說簑縮鎖爍鑠|ta他它她牠塔塌榻遢遝踏撻蹋獺|tai太台汰抬胎苔泰跆態臺颱檯薹|tan坍坦帑炭倘唐堂探淌袒貪棠毯湯覃塘搪痰嘆瑭碳歎潭膛談趟躺壇曇燙糖檀螳醣罈譚鏜儻攤灘癱|tao洮套桃討逃啕掏淘陶萄滔絛濤檮韜饕|te特慝|ten疼滕謄藤騰籐|ti剃剔悌涕屜惕梯逖啼提替緹踢銻蹄嚏題體|tian天田忝恬畋添甜腆填鈿舔靦闐|tiao佻挑迢條眺窕覜跳蜩鯈|tie帖貼餮鐵|tin汀听廷亭庭挺停梃婷艇蜓霆聽廳|tong同彤桐桶統通痛童筒僮慟銅潼瞳|tou投偷透骰頭|tu土凸吐禿兔突徒屠荼途菟塗圖酴|tuan湍團糰|tui退推蛻腿褪頹|tun屯吞豚飩臀|tuo托佗妥拓拖沱陀柝託脫唾跎馱駝橢鴕|wa瓦哇娃挖媧蛙窪襪|wai外歪崴|wan丸亡王妄汍完忘汪宛往旺枉玩罔剜挽婉惋惘晚望皖腕碗萬頑綰網蜿輓豌輞魍彎灣|wei未危圩位尾味委威洧為畏胃韋娓桅偽偉偎唯尉帷惟喂圍幃渭猥萎逶微煨痿葦違維慰緯蔚衛諉謂濰薇褽闈餵鮪魏巍|wen文刎吻抆汶玟紋紊翁蚊問雯嗡塭溫聞蓊瘟甕穩|wo我沃臥倭握渥渦萵斡窩蝸撾擭齷|wu兀五勿午毋戊伍圬汙污吾吳巫武物侮屋唔悟捂烏務晤梧無嗚塢蜈寤舞誣誤嫵憮蕪鎢霧騖鵡鼯|xi夕兮汐西吸希系昔析矽係洗唏奚席息徙悉惜晞淅烯細習喜晰犀稀翕媳溪僖熙熄蓆蜥隙嘻嬉潟膝熹羲錫戲檄禧蟋谿璽繫譆曦犧襲|xia下匣狎俠柙夏峽狹暇煆瑕遐瞎蝦嚇轄霞黠|xian仙先向享弦秈咸巷庠相祆限香峴啣掀涎現祥絃舷莧陷廂湘翔象鄉閑閒項嫌想羨腺蜆詳像僩銜銑餉嫻箱線賢憲暹橡縣險餡襄鮮嚮獻霰鹹瓖蘚響饗纖顯鑲|xiao小孝肖哮宵效校消笑崤梟淆逍傚硝詨嘐嘯銷霄曉蕭篠簫瀟囂驍|xie邪些協卸泄洩屑挾脅偕斜械紲楔歇榭勰寫鞋頡懈諧燮褻謝邂擷瀉蠍蟹攜|xin心刑行形杏辛邢姓幸性昕欣芯信型星倖陘悻硎訢惺猩新腥鋅興醒薪馨釁|xiong凶兄兇匈洶胸雄熊|xiu休朽秀岫咻修羞脩袖嗅溴繡鏽|xu吁戌旭序卹恤洫胥徐栩訏敘勗許酗婿絮虛須煦頊緒蓄需噓墟蓿續鬚|xuan玄宣炫晅眩軒旋喧渲絢暄萱鉉漩諼選璿懸癬|xue穴血削雪靴學薛|xun旬汛迅巡徇洵殉荀訊訓勛尋巽循詢馴遜潯潠勳蕈壎燻薰醺|ya丫牙呀亞押芽軋蚜啞崖涯琊訝氬雅衙鴉鴨壓|yan央仰羊妍言佯奄岩延怏泱沿炎兗咽彥徉殃洋研衍唁宴恙晏氧烊秧胭偃掩淹焉眼堰揚湮焰硯腌菸郾陽雁暘楊煙煬厭嫣演漾瘍筵鞅樣醃養燕燄諺閻鴦檐縯鍚顏颺嚥簷嚴癢儼贗鼴巖饜驗艷魘鹽釅豔|yao夭爻吆妖杳肴咬姚要窈舀堯搖腰榣瑤遙窯餚謠邀曜藥耀鷂鑰|ye也曳冶夜耶頁掖液野腋暍業椰爺葉噎曄謁鄴靨|yi一乙已弋刈以亦伊圯夷屹衣佚役抑沂矣迆邑依佾宜怡易咦咿奕姨帟弈疫羿迤倚栘浥益胰訑偯異痍移翌壹揖椅貽軼逸意溢睪義肄裔詣飴旖漪疑蜴億儀毅誼劓噫憶縊遺頤翳翼臆彝醫鎰繹藝蟻議譯囈懿驛|yin尹引印因吟迎垠姻映盈胤英音殷氤茵蚓郢寅淫陰硬飲塋楹瑛夤慇熒鄞銀影瑩蔭嬴穎縈螢嬰應營膺隱瀛蠅霪嚶罌贏櫻瓔鶯癮纓鷹鸚|yo唷喲|yong永用佣甬泳俑勇涌邕庸恿湧詠傭蛹雍慵鄘壅擁踴臃|you又尢友尤右幼由有佑攸酉侑油囿宥幽柚疣祐悠莠游猶郵猷遊釉鈾誘憂牖魷優黝鼬|yu于予玉宇羽聿余妤育芋迂於盂臾雨俞昱禹禺竽紆郁圄堉娛峪浴圉域庾御敔欲淤雩魚喻寓愉渝腴萸隅馭愚愈榆毓煜瑜瘀虞裕遇逾預嫗漁獄瘉與語慾蝓褕諛餘澦禦覦諭豫嶼燠輿歟癒譽齬鬱籲|yuan元沅垣怨爰苑冤原員袁院淵媛援湲園圓源猿愿遠鳶緣鴛轅願騵|yue曰月刖岳玥約悅軏越粵閱嶽躍籥|yun云允勻孕昀芸紜耘雲慍暈筠運隕氳熨醞韻蘊|za扎乍匝札吒咋柞炸眨砸砟偺紮蚱喳渣詐搾閘榨雜臢|zai仔再在宅災哉宰栽窄債載寨摘齋|zan丈仗占佔杖沾長咱奘展站帳張斬章掌棧湛脹盞葬詹嶄幛彰漳漲獐綻臧障暫樟璋賬戰瘴霑氈蟑輾瞻簪贊鏨譫贓臟髒瓚蘸讚|zao爪召兆早找灶皂招沼昭炤蚤釗啁造棗棹詔照罩肇趙遭噪澡燥糟櫂藻譟躁鑿|ze仄折者則哲浙笮責這蜇嘖摺輒蔗赭遮擇澤褶謫轍鷓|zei賊鯽|zen正圳征怔枕爭甽怎拯政珍貞振朕症疹真砧針陣偵崢掙猙幀証診斟楨睜榛甄禎箏蒸賑增徵憎箴諍鄭震鴆整臻錚繒鎮證贈鯖癥|zi子之支止卮只汁字旨自至吱址孜志制姊枝治泜炙直知肢芝芷咨咫姿姪峙指祉籽胝致值恣玆祗秩紙脂茲衹隻執梓梔淄痔窒趾孳智植殖滋痣紫蛭滓稚置訾資貲輊雉摭漬滯緇蜘製誌幟摯緻質輜諮錙髭櫛擲織職躑躓|zong中仲宗忠盅重冢衷眾終棕傯塚腫種粽綜踵總縱鍾蹤鬃鐘|zou州舟肘走咒周妯宙帚冑奏洲紂胄晝陬揍粥軸週鄒皺縐鄹籀驟|zu主朱竹住佇助足侏卒拄杼注竺阻俎柱株珠祖祝租茱族渚硃組蛀逐煮筑著蛛註詛貯誅跦箸銖諸豬駐築燭鏃躅鑄囑矚|zua抓|zuai拽|zuan壯妝狀專莊裝僎撞撰樁篆磚賺轉顓纂囀鑽|zui隹追最惴罪綴嘴墜醉蕞錐贅|zun肫准尊準撙諄樽遵|zuo左佐作坐灼卓拙斫昨茁座捉桌祚酌做啄涿琢濁擢濯鐲';
  var soundMap;
  function sound(c) {
    if (!soundMap) {
      soundMap = {};
      SOUND_TABLE.split('|').forEach(function (g) {
        var key = g.match(/^[a-zü]+/)[0];
        g.slice(key.length).split('').forEach(function (ch) { soundMap[ch] = key; });
      });
    }
    if (c >= '0' && c <= '9') c = '零一二三四五六七八九'[+c]; // 「1酷」也要能對到「衣褲」
    return soundMap[c] || c;
  }
  // 在 text 裡找跟 name 每個字讀音都相同的一段，找不到回傳 ''
  function soundsLike(text, name) {
    if (name.length < 2) return '';
    text = text.replace(/\s+/g, ''); // 辨識結果有時在字中間插空格
    for (var i = 0; i + name.length <= text.length; i++) {
      var j = 0;
      while (j < name.length && sound(text[i + j]) === sound(name[j])) j++;
      if (j === name.length) return text.substr(i, name.length);
    }
    return '';
  }
  var heardAs = ''; // 這次靠讀音對到分類時，實際聽到的字（不要留在品項裡）

  // 「其它」和「其他」視為同一個詞（語音辨識只會給其中一種寫法）
  function same(s) { return String(s || '').replace(/其它/g, '其他'); }

  function findCategory(text, cats, typeHint) {
    var pool = cats.filter(function (c) { return !typeHint || c.type === typeHint; })
      .map(function (c) { return { major: same(c.major), sub: same(c.sub), type: c.type, origin: c }; });
    heardAs = '';
    var found = match(same(text), pool);
    return found && found.origin;
  }

  function match(text, pool) {
    var byLength = pool.slice().sort(function (a, b) { return b.sub.length - a.sub.length; });
    var i, j, hit;
    // 0. 明講「大分類＋其他」
    for (i = 0; i < pool.length; i++) {
      if (pool[i].sub === '其他' && text.replace(/\s+/g, '').indexOf(pool[i].major + '其他') >= 0) return pool[i];
    }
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
    // 1.5 子分類的同音字（例：臨時百貨 → 零食百貨），長的名稱優先
    for (i = 0; i < byLength.length; i++) {
      if (byLength[i].sub === '其他') continue;
      var names = [byLength[i].sub].concat(byLength[i].sub.split(/[\/、]/));
      for (j = 0; j < names.length; j++) {
        var said = soundsLike(text, names[j]);
        if (said) { heardAs = said; return byLength[i]; }
      }
    }
    // 2. 有沒有講到大分類（同音也算）。有的話只在這個大分類裡找，不亂記到別類
    function named(m) { return m !== '收入' && text.indexOf(m) >= 0; }
    var major = pool.filter(function (c) { return named(c.major); })[0];
    if (!major) {
      for (i = 0; i < pool.length && !major; i++) {
        if (pool[i].major === '收入') continue;
        var heard = soundsLike(text, pool[i].major);
        if (heard) { major = pool[i]; heardAs = heard; }
      }
    }
    var scope = major ? pool.filter(function (c) { return c.major === major.major; }) : pool;
    // 3. 常見詞彙
    for (i = 0; i < HINTS.length; i++) {
      if (!HINTS[i][0].test(text)) continue;
      hit = scope.filter(function (c) { return HINTS[i][1].test(c.sub); })[0];
      if (hit) return hit;
    }
    // 4. 對不到子分類：一律記到該大分類的「其他」（沒有這個子分類也記成「其他」）
    function otherOf(c) {
      var found = pool.filter(function (x) { return x.major === c.major && x.sub === '其他'; })[0];
      return found || { major: c.major, sub: '其他', type: c.type, origin: { major: c.origin.major, sub: '其他', type: c.type } };
    }
    if (major) return otherOf(major);
    for (i = 0; i < HINTS.length; i++) {
      if (!HINTS[i][0].test(text)) continue;
      hit = pool.filter(function (c) { return HINTS[i][1].test(c.major); })[0];
      if (hit) return otherOf(hit);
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
    var rest = same(a.rest);
    if (category) {
      same(category.sub).split(/[\/、]/).concat(same(category.major)).forEach(function (w) {
        if (w && w !== '其他' && w !== '收入') rest = rest.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!店)'), ' ');
      });
    }
    if (category && heardAs) rest = rest.replace(new RegExp(heardAs.split('').join('\\s*')), ' ');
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
      item: category && same(category.sub) === '其他' && item === '其他' ? '' : item.slice(0, 30),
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
    // 連大分類都聽不出來：記到第一個「其他」；沒有任何「其他」就用第一個大分類的「其他」
    var cat = r.category || pool.filter(function (c) { return same(c.sub) === '其他'; })[0] ||
      (pool[0] && { major: pool[0].major, sub: '其他' });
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

  function useHold(R, latest, tapHint) {
    var onS = R.useState(false), listening = onS[0];
    var busyS = R.useState(false), busy = busyS[0];
    var phaseS = R.useState(''), phase = phaseS[0]; // 'saving' 放開後收尾中
    var sess = R.useRef(null);

    function stop() {
      var x = sess.current;
      sess.current = null;
      if (x) {
        clearTimeout(x.limit); clearTimeout(x.again);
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

    // 按住麥克風說話、放開記帳：什麼時候講完由使用者決定，中途停頓不會自動結束。
    // FLUSH：放開後最多等手機把字送完；LIMIT：沒收到放開事件時的保險
    var FLUSH = 2500, LIMIT = 60000, TAP = 400;
    // 用 stop() 而不是直接中斷，讓手機把已經收到、還沒回傳的字送完再記帳
    function wrapUp() {
      var x = sess.current;
      if (!x || x.stopping) return;
      if (!x.rec) { finalize(); return; }
      x.stopping = true;
      phaseS[1]('saving');
      clearTimeout(x.limit); clearTimeout(x.again);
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
        x.current = said;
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
        // 手機自己中斷收音，但手指還按著：接著聽
        x.again = setTimeout(function () {
          try { listen(x, SR); } catch (e) { if (x.heard) finalize(); else fail('無法啟動語音辨識'); }
        }, 150);
      };
      x.rec = r;
      r.start();
    }

    function press() {
      if (sess.current) return;
      var SR = root.SpeechRecognition || root.webkitSpeechRecognition;
      if (!SR) { fail('這個瀏覽器不支援語音辨識'); return; }
      var x = { heard: '', current: '', since: Date.now() };
      sess.current = x;
      x.limit = setTimeout(wrapUp, LIMIT);
      try { listen(x, SR); onS[1](true); } catch (e) { fail('無法啟動語音辨識'); }
    }
    function release() {
      var x = sess.current;
      if (!x || x.stopping) return;
      // 只點一下、還沒說話
      if (Date.now() - x.since < TAP && !x.heard && !x.current) { fail(tapHint); return; }
      wrapUp();
    }
    return { listening: listening, busy: busy, phase: phase, press: press, release: release, stop: stop };
  }

  function VoiceEntry(props) {
    var R = root.React, h = R.createElement;
    var latest = R.useRef(props), row = R.useRef(null);
    var hold = useHold(R, latest, '請按住麥克風說話，放開就記帳');
    var listening = hold.listening, busy = hold.busy, phase = hold.phase, press = hold.press, release = hold.release, stop = hold.stop;
    var modeS = R.useState(function () { try { return root.localStorage.getItem('wt_entry_mode') === 'voice'; } catch (e) { return false; } });
    var voice = modeS[0], topS = R.useState(0);
    R.useLayoutEffect(function () { if (row.current) topS[1](row.current.parentNode.offsetTop + row.current.parentNode.offsetHeight + 8); }, [voice]);
    function choose(next) {
      if (!next) stop();
      modeS[1](next);
      try { root.localStorage.setItem('wt_entry_mode', next ? 'voice' : 'manual'); } catch (e) {}
    }
    latest.current = props;

    function isKey(e) { return e.key === ' ' || e.key === 'Enter'; }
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

    var panel = h('div', { 'data-testid': 'voice-panel', style: { position: 'absolute', left: 0, right: 0, bottom: 0, top: topS[0] + 'px', zIndex: 10, background: dark ? '#171717' : '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '18px', padding: '16px', paddingTop: '19vh', textAlign: 'center' } },
      h('button', { type: 'button', 'data-testid': 'voice-open', disabled: busy, 'aria-label': '按住說話，放開記帳',
        onPointerDown: function (e) {
          if (e.button) return;
          e.preventDefault();
          // 手指滑出按鈕仍收得到放開事件
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
          press();
        },
        onPointerUp: release, onPointerCancel: release,
        onKeyDown: function (e) { if (isKey(e)) { e.preventDefault(); if (!e.repeat) press(); } },
        onKeyUp: function (e) { if (isKey(e)) { e.preventDefault(); release(); } },
        onContextMenu: function (e) { e.preventDefault(); },
        style: { width: '128px', height: '128px', borderRadius: '999px', fontSize: '52px', color: '#fff', background: listening ? '#E11D48' : '#7D654D', boxShadow: listening ? '0 0 0 14px rgba(225,29,72,.18)' : '0 8px 24px rgba(125,101,77,.35)', touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } }, '🎤'),
      h('div', { role: 'status', style: { fontSize: '17px', fontWeight: 700, color: fg } }, busy || phase === 'saving' ? '記帳中…' : listening ? '錄音中…放開就記帳' : '按住麥克風說話'),
      h('div', { style: { fontSize: '13px', color: soft, lineHeight: 1.8 } }, '例如：「早餐原味蛋餅30(元)，備註晨間廚房」', h('br'), '按住說話，講完再放開'));
    return h(R.Fragment, null, switcher, panel);
  }

  // 首頁「+ 記帳」：點一下照舊開記帳視窗；長按直接語音記帳，放開就記帳
  var LONG = 450, SLOP = 12;
  function VoiceHoldButton(props) {
    var R = root.React, h = R.createElement;
    var latest = R.useRef(props);
    latest.current = props;
    var hold = useHold(R, latest, '請按住按鈕說話，放開就記帳');
    var wait = R.useRef(null), held = R.useRef(false), from = R.useRef(null);
    function cancelWait() { clearTimeout(wait.current); wait.current = null; }
    function up() { cancelWait(); if (held.current) hold.release(); }
    R.useEffect(function () { return cancelWait; }, []);
    // 長按途中切走 App：放棄這次錄音，不記帳
    R.useEffect(function () {
      function hidden() { if (document.visibilityState === 'hidden') { cancelWait(); hold.stop(); } }
      document.addEventListener('visibilitychange', hidden);
      return function () { document.removeEventListener('visibilitychange', hidden); };
    }, []);
    var button = h('button', {
      type: 'button', className: props.className, title: '記帳', 'aria-label': '記帳',
      onPointerDown: function (e) {
        held.current = false;
        if (e.button || !latest.current.enabled || hold.busy) return;
        from.current = { x: e.clientX, y: e.clientY };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
        cancelWait();
        wait.current = setTimeout(function () {
          wait.current = null;
          held.current = true;
          if (root.navigator.vibrate) root.navigator.vibrate(30);
          hold.press();
        }, LONG);
      },
      onPointerMove: function (e) {
        if (wait.current && Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > SLOP) cancelWait();
      },
      onPointerUp: up, onPointerCancel: up,
      onClick: function () { if (held.current) { held.current = false; return; } latest.current.onTap(); },
      onContextMenu: function (e) { e.preventDefault(); },
      style: { touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none', flexDirection: 'column', lineHeight: 1.35 }
    }, h('span', null, '+ 記帳'),
      // 只有首頁能長按；不支援語音辨識的瀏覽器不顯示提示
      props.enabled && (root.SpeechRecognition || root.webkitSpeechRecognition)
        ? h('span', { 'data-testid': 'hold-hint', style: { fontSize: '11px', fontWeight: 500, opacity: .85 } }, '長按說話') : null);
    var saving = hold.busy || hold.phase === 'saving';
    var overlay = (hold.listening || saving) && root.ReactDOM.createPortal(h('div', { 'data-testid': 'voice-hold', role: 'status',
      style: { position: 'fixed', left: '16px', right: '16px', bottom: '130px', zIndex: 45, pointerEvents: 'none', margin: '0 auto', maxWidth: '360px', padding: '18px', borderRadius: '20px', textAlign: 'center', color: '#fff', background: 'rgba(40,32,24,.93)', boxShadow: '0 10px 30px rgba(0,0,0,.3)' } },
      h('div', { style: { fontSize: '34px' } }, '🎤'),
      h('div', { style: { fontSize: '17px', fontWeight: 700 } }, saving ? '記帳中…' : '錄音中…放開就記帳'),
      h('div', { style: { fontSize: '13px', opacity: .8, marginTop: '6px' } }, '例如：「早餐原味蛋餅30(元)，備註晨間廚房」')), document.body);
    return h(R.Fragment, null, button, overlay);
  }

  root.__parseVoice = parse;
  root.__VoiceHoldButton = VoiceHoldButton;
  root.__VoiceEntry = VoiceEntry;
  root.__voiceSave = save;
})(typeof window !== 'undefined' ? window : this);
