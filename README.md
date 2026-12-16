# 巴士班次監察（GitHub 版）

公開版香港巴士班次監察：即時班次直接向運輸署開放 ETA 攞數據，邊個開邊個即時睇；
背景紀錄由 GitHub Actions 每 5 分鐘抓取一次，存入 `data/records.json`，
網頁再按時間表時段判定加班（綠）／疑似收車（紅）／消失（黃）。

監察路線：6、8、36A（循環線，只記錄梨木樹總站）、36B、42M、203E、
211（循環線，只記錄翠竹花園總站）、W2（只記錄高鐵（西九龍站）➡️觀塘）、
214、270A、278X，共 19 個監察點。

## 上載到 GitHub（逐步）

1. 解壓 `bus-monitor-github.zip`，入面有一個 `bus-monitor-github` 資料夾。
2. 去 [github.com](https://github.com) 登入，撳右上角 **+ → New repository**。
3. Repository name 填例如 `bus-monitor`，揀 **Public**，唔好剔 Add a README，
   撳 **Create repository**。
4. 上載檔案（二選一）：
   - **網頁上載**：喺新 repo 頁面撳 **uploading an existing file**，
     將 `bus-monitor-github` 資料夾入面**所有內容**（包括 `.github` 資料夾）
     拖入去，撳 **Commit changes**。
     注意：要上載資料夾入面嘅內容，唔係成個資料夾，咁 `index.html` 先喺 repo 根目錄。
   - **Git 指令**（識用 terminal 先）：
     ```bash
     cd bus-monitor-github
     git init
     git add .
     git commit -m "bus headway monitor"
     git branch -M main
     git remote add origin https://github.com/<你嘅用戶名>/bus-monitor.git
     git push -u origin main
     ```
5. 開 GitHub Pages：repo → **Settings → Pages** →
   Build and deployment 嘅 Source 揀 **GitHub Actions**。
   之後每次 push，`deploy-pages` workflow 會自動部署，
   網址係 `https://<你嘅用戶名>.github.io/bus-monitor/`。
6. 開 Actions 寫入權限（記錄器要 commit 紀錄）：
   repo → **Settings → Actions → General** →
   Workflow permissions 揀 **Read and write permissions** → Save。
7. 啟動第一次記錄：repo → **Actions** → `record-bus-eta` → **Run workflow**。
   成功之後，`data/records.json` 會多咗第一筆快照，
   之後每 5 分鐘自動記錄一次。Actions 頁面可以睇每輪成功／失敗。

## 判定方法

- **綠色（疑似加班）**：間隔比該時段時間表下限少至少 2 分鐘。
- **紅色（疑似收車後一班）**：間隔超過時間表上限 +2 分鐘。
- **黃色「消失」**：曾被記錄、未到開出時間（至少早 8 分鐘）就喺系統消失、
  之後冇再出現；唔計入加班／超標，下一班間隔跳過佢計。
- 框上細字係實際間隔（時間表間隔），例如 `25(20)`、`10(15-20)`。
- 除 211 外，每個方向同時追蹤第 2、3、4 站作內部核對（唔顯示）：
  消失班次如果喺下游站出現過會回復正常；
  紅框間隔中間如果下游顯示有車開過而總站漏錄，唔當收車。
- 顏色唔儲存，每次開頁按已儲存開車時間重新判定，
  超標數＝紅框數、加班數＝綠框數。
- 脫班率＝疑似收車 ÷（記錄開車＋疑似收車），連分子分母顯示。

## 改路線／改時間表

所有路線、方向同時間表時段都喺 **`config.json`**：

- 每個監察點一個 object：`route`、`bound`（outbound／inbound）、
  `origin`、`destination`、`downstream`（係咪追蹤第 2/3/4 站）、
  `bands`（weekday／saturday／sunday，時段 exact 列出、唔合併，
  `end` 可以寫 `24:30`、`25:10` 表示凌晨）。
- 加新路線：複製一個監察點改路線同方向，再喺 `assets/app.js` 頂部
  `ROUTE_ORDER` 加返路線編號。
- 270A／278X／W2 嘅時段係按九巴公開時間表抄錄，上載前建議再對照
  [九巴網站](https://www.kmb.hk) 核實一次；時間表有改動時改 `config.json` 就得。

## 本地測試

```bash
python3 scripts/recorder.py --dry-run   # 只抓取唔寫檔
python3 scripts/recorder.py             # 抓取並 append 到 data/records.json
python3 -m http.server 8000             # 開 http://localhost:8000 睇網頁
```

記錄器只用 Python 標準庫，唔使安裝任何套件。

## 限制

- GitHub Actions 定時任務**最密每 5 分鐘一次**，而且開始時間可能遲幾分鐘；
  密車路線（例如 211）可能漏錄個別班次，開車時間係「記錄到嘅班次」，
  唔係完整班次表。
- GitHub 免費帳戶嘅 Actions 分鐘：公開 repo 免費；私有 repo 有每月額度，
  每 5 分鐘跑一次會好快用完，建議用公開 repo。
- `data/records.json` 會隨時間變大；跑幾個月之後可以考慮按月分檔。
- 判定係按 ETA 記錄推算（疑似加班／收車／消失），唔係巴士公司確認；
  投訴前請自行核對截圖同時間表。
- 數據來源：運輸署開放數據
  [data.etabus.gov.hk](https://data.etabus.gov.hk)（九巴）同
  [rt.data.gov.hk](https://rt.data.gov.hk)（城巴，如適用）。
  本程式唔包含任何個人資料。

公開網站：https://man0048.github.io/bus-monitor/
