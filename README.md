# Bill需省

個人與情侶共同記帳系統。手機優先的 PWA，可安裝到主畫面、離線使用；資料存在 Firebase Firestore（Spark 免費方案），另有獨立的管理後台。App 完全免費，沒有付費功能。

## 功能

**記帳**
- 收入／支出記帳，手機數字鍵支援加減乘除；大分類＋子分類，圖示與排序可自訂
- 付款方式管理（可停用）、月預算與分類預算
- 首頁月份／自訂區間檢視、統計圖表（月統計、年結餘、成員佔比）
- CSV 匯出／匯入、JSON 備份／還原
- 多幣別、淺色／深色／自動主題、離線可用

**共同帳本**
- 以 Google Email 邀請（上限 5 人）
- 對方接受或拒絕，邀請者都會收到通知
- 擁有者可改名稱、幣別、移除成員、封存、永久刪除
- 建立帳本時可選「共同帳本」或「個人帳本」；預設的個人帳本不能封存或刪除，自己另外建立的個人帳本可以

**登入方式**
- Google 登入：資料存雲端，可跨裝置同步、使用共同帳本
- 免登入本機儲存：資料只存在這台裝置的瀏覽器，不會上傳、沒有共同帳本，重整後仍停留在本機模式；清除瀏覽器資料就會消失

**公告與意見回饋**
- 全體公告：免登入也看得到，首頁最多顯示 3 則，前面的下架或過期會由後面的遞補；重要公告無法關閉
- 指定給單一使用者的通知
- 使用者可送出意見回饋（500 字內、間隔 30 秒），管理員回覆後顯示在「我的回饋紀錄」

**管理後台（admin.html）**
- 儀表板、使用者列表、公告、意見回饋
- 使用者列表依「創始管理員 → 管理員 → 一般使用者」排序，可看最後活動時間（以使用者最後開啟 App 為準）
- 公告可排順序、指定對象；過期公告會在管理員開後台時自動下架
- 停用帳號、註銷帳號、指派管理員

## 權限

| 動作 | 創始管理員 | 一般管理員 |
| --- | --- | --- |
| 看使用者／帳本／回饋 | ✓ | ✓ |
| 發公告、回覆回饋 | ✓ | ✓ |
| 停用／解除停用 | ✓ | ✓ |
| 註銷帳號 | ✓ | ✗ |
| 指派／移除管理員 | ✓ | ✗ |

- 創始管理員不能被任何人停用、註銷或移除（前端與 Firestore 規則都有擋）
- 是否為管理員，以 Firestore 裡是否存在 `admins/{uid}` 文件判斷
- 註銷只會刪除該使用者的個人資料與個人帳本內容；Firebase Authentication 帳號無法從前端刪除，需到 Console 手動處理；共同帳本不會被刪除

## 檔案結構

```
index.html      主程式（React，單檔打包）
admin.html      管理後台（獨立頁面）
sw.js           Service Worker（離線快取）
manifest.json   PWA 設定
icon.png / icon-512.png
vendor/         React 與 Firebase SDK（含 App Check，本機自帶，不依賴 CDN）
rule.txt        Firestore 安全規則（貼到 Firebase Console 發布）
```

## 資料集合（Firestore）

`profiles`、`ledgers`、`transactions`、`categories`、`payment_methods`、`budgets`、`ledger_invitations`、`admins`、`blocked`、`announcements`、`user_notices`、`feedback`，另有 `plans`、`redeemCodes`（舊的兌換機制，規則仍保留）。

## 部署

1. 到 Firebase Console 建立專案，啟用 **Authentication → Google** 登入。
2. 建立 **Firestore**（Spark 方案即可）。
3. **Authentication → Settings → Authorized domains** 加入你的網站網域（例如 GitHub Pages 網址）。
4. 把 `rule.txt` 的內容貼到 **Firestore → 規則** 並發布。每次修改規則都要重新發布。
5. 建立複合索引：集合 `transactions`，欄位 `ledger_id`（升冪）＋ `date`（升冪）。沒有索引時 App 會退回讀取整個帳本並顯示提示，用量會變大。
6. 把所有檔案上傳到 GitHub 儲存庫（本專案用網頁介面手動上傳），啟用 GitHub Pages。
7. **建立第一位管理員**：登入一次後，到 Firestore 手動新增 `admins` 集合，文件 ID 填該帳號的 UID，欄位可填 `email`。之後用該帳號登入 `admin.html`。

`firebaseConfig` 已寫在 `index.html` 與 `admin.html` 裡（`__FBC`），換專案時要同時改兩個檔案。Firebase 網頁設定不是機密，真正的保護是 Firestore 規則；建議再到 Google Cloud Console → API 與服務 → 憑證，把這把 API 金鑰限制為只能從你的網域呼叫。

## 防止額度被濫用（App Check，選用）

`firebaseConfig` 是公開的，別人可以拿去呼叫你的專案。Firebase App Check 會驗證請求是否來自你的網站，擋掉其他來源的請求。

1. Firebase Console → App Check → 註冊網頁 App，選 reCAPTCHA v3（或 Enterprise），取得「網站金鑰」。
2. 把 `index.html` 與 `admin.html` 裡的 `const __ACK=""` 改成該網站金鑰。
3. 先觀察 App Check 的指標頁，確認請求都通過驗證，再對 Firestore 與 Authentication 開啟「強制執行」。太早強制執行會讓還沒更新的舊版 App 讀不到資料。

`__ACK` 留空時不會啟用 App Check，App 照常運作。

## 更新注意事項

- 每次修改 `index.html`，都要同步更新 `sw.js` 裡的快取名稱 `warm-tracker-<10 碼>`，否則使用者可能繼續用舊的快取。
- App 內的「使用說明」要跟著功能一起更新；只有管理員用的功能刻意不寫進去。
- 規則有改動時，記得重新發布 `rule.txt`。

## 額度（Spark 免費方案）

每日上限：讀取 5 萬、寫入 2 萬、刪除 2 萬。

- 本機（免登入）模式的帳目不會讀寫 Firestore，不耗額度；開啟 App 時只會讀取一次上架中的公告（最多 20 筆）
- 登入使用者的讀寫才會計入額度；首頁只讀取目前顯示的月份
- 個人帳本的讀取做了本機快取：過去月份讀一次後存在裝置上（7 天內不再重讀），目前月份 10 分鐘內重開不重讀，分類與付款方式 8 小時內不重讀；自己在這台裝置的新增、修改、刪除會立即反映，不需要重讀
- 共同帳本維持即時同步（每位成員的變動都會即時讀到）
- 在另一台裝置修改個人帳本後，這台最多要等上述時間才會看到；要立刻更新，到「設定 → 帳本與共同記帳」按「重新同步資料」
- 管理後台各分頁只在第一次點開時才讀取需要的資料，「重新整理」只重讀目前分頁
- 規則裡的 `get()` / `exists()` 也算讀取

## 限制

- 沒有伺服器，所以做不到推播通知、App 圖示角標、自動排程（例如公告到期自動下架只能在管理員開後台時觸發）。要做推播需要 Cloud Functions（Blaze 方案）或外部伺服器。
- 本機模式使用者無法被後台管理（沒有帳號），也收不到指定通知。
- 更新與測試目前沒有自動化流程，修改後請實際登入驗證。
