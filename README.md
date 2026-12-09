# Amway Room Booking - Playwright 自动化测试

基于 [Playwright](https://playwright.dev/) + TypeScript 的端到端(E2E)自动化测试项目,覆盖 Amway Japan QA 环境中 Room Booking 的两端:

| 端 | 地址(QA) | 登录方式 |
|---|---|---|
| **ABO 前台**(会员预订房间) | `https://ngcom.qa.amway.co.jp/business/events/booking` | 站点自有登录表单 |
| **Admin 后台**(设施 / 房间 / 设备管理) | `https://admin-qa.jp-preprod.ngcom.amway.net` | Azure AD SSO + Microsoft Authenticator MFA |

## 目录

1. [项目简介](#1-项目简介-project-overview)
2. [环境搭建与配置](#2-环境搭建与配置-environment-setup)
3. [如何运行测试](#3-如何运行测试-how-to-run-tests)
4. [测试报告及日志](#4-测试报告及日志-test-reports--artifacts)
5. [如何维护与新增用例](#5-如何维护与新增用例-how-to-maintain--add-test-cases)
6. [他人使用指南](#6-他人使用指南-team-collaboration--usage-guide)

---

## 1. 项目简介 (Project Overview)

- **技术栈**: Node.js + TypeScript + `@playwright/test`,用 `dotenv` 读取 `.env`。
- **规模**: 15 个 spec 文件 + 2 个登录 setup,共 166 个用例(含 2 个 setup)。数字来自 `npx playwright test --list`(2026-10-30)。
- **附带工具**: `dashboard/` 是一个独立的本地测试 Dashboard(React + Vite 前端,Express 后端,只监听 `127.0.0.1`),有自己的 `package.json`。测试项目本身不依赖它。

### 测试模块一览

**ABO 前台**(project `chromium-ngcom`)

"是否写 QA 数据"一栏的详细说明(清理方式、是否验证)见 [3.5](#35-会创建或修改-qa-数据--执行付款的测试)。

| 文件 | 需求 / 模块 | 用例数 | 是否写 QA 数据 |
|---|---|---|---|
| `tests/NGCOM-BookARoom.spec.ts` | 部屋を予約 tab:搜索面板、跳转搜索结果 | 11 | **未确认**:代码没有拦截写请求,也没有逐条核实是否只读 |
| `tests/NGCOM-MyBookings.spec.ts` | 予約一覧:今後の予約 / 過去の予約、取消预订 | 12 | **是**:「确认取消预订后…」自建 1 个预订并**真实付款**,再取消。其他用例读取已有预订,没有拦截写请求 |
| `tests/NGCOM-EVN-292.spec.ts` | EVN-292 搜索结果页:结果数、网格、筛选、すべてクリア | 12 | **未确认**:注释写的是只读,但代码没有拦截写请求 |
| `tests/NGCOM-booking-flow.spec.ts` | EVN-396 预订弹窗:日历、时段、合计、Step 2 字段、设备、票价提醒 | 14 | 否(拦截所有非 GET 的 combookingas 请求) |
| `tests/NGCOM-EVN-392.spec.ts` | EVN-392 设施详情页:图片、信息、分享、搜索、房间轮播 | 6 | 否(拦截所有非 GET 的 combookingas 请求) |
| `tests/NGCOM-EVN-311.spec.ts` | EVN-311 预订详情页 | 13 | 否(拦截所有非 GET 的 `/api/` 请求;TC13 只打开取消弹窗并点「戻る」) |
| `tests/NGCOM-EVN-337.spec.ts` | EVN-337 结账页:核对、锁定、离开、条款、付款、感谢页 | 9 | **是**:TC1–TC4 各创建 1 个未付款预订(没有清理代码);TC5 **真实付款**,付款组 `afterAll` 尝试取消 |
| `tests/NGCOM-BookAndPay.spec.ts` | 完整流程:预订 → 信用卡付款 → 予約一覧确认 | 1 | **是:真实付款,没有清理** |

**Admin 后台**(project `chromium-admin`)

| 文件 | 需求 / 模块 | 用例数 | 是否写 QA 数据 |
|---|---|---|---|
| `tests/EVN-64.spec.ts` | EVN-64 设施新建与管理(原 TC13 已移除,编号保留为 1–12、14、15) | 14 | **是**:TC2 每次运行新建 1 个 Facility,**后端无法删除,只能停用**;其他用例修改一个固定的 Fixture Facility 再恢复 |
| `tests/EVN-141.spec.ts` | EVN-141 设备管理 | 11 | **是**:新建 / 修改 / 删除 `AUTO-EVN141-` Equipment / Room,`afterEach` 删除(不验证结果) |
| `tests/Admin-Room-Management.spec.ts` | 房间管理 | 18 | **是**:新建 / 编辑 / 停用 / 删除 `AUTO-ROOM-` Room,`afterEach` 删除(错误被忽略) |
| `tests/Admin-Combine-Room-Management.spec.ts` | EVN-281 / EVN-279 合并房间管理 | 20 | **是**:新建 Room / Combined Room,第 19 条删除自建的 Combined Room;清理错误被忽略 |
| `tests/EVN-426.spec.ts` | EVN-426 Admin 预订列表(TC13「Reopen Closed Status Room Slot」已移除) | 12 | **是**:TC8 / TC10 各建 1 个免费 Internal Use 预订,`afterEach` 取消;其余用例拦截写请求 |
| `tests/EVN-479.spec.ts` | EVN-479 Closures | 8 | **是**:TC3–TC6 / TC8 各建 1 个 Closure(**TC4 关闭整个 Facility 一天**),`afterEach` 删除;其余用例拦截写请求 |

**其他**

| 文件 | 说明 | project |
|---|---|---|
| `tests/EVN-T205.spec.ts` | 设施保存时服务器返回 500,已填数据不丢失(所有 `/api/` 请求被替换成 500,保存不会到达服务器) | `chromium` |
| `tests/ngcom.setup.ts` | ABO 登录一次并保存登录状态 | `ngcom-setup` |
| `tests/admin.setup.ts` | Admin 登录一次(需人工批准 MFA)并保存登录状态 | `admin-setup` |

### 目录结构

```
playwright-tests/
├── playwright.config.ts      # 全局配置: 超时、重试、报告、5 个 project
├── package.json              # npm scripts (test / test:ui / report / demo:*)
├── tsconfig.json
├── .env.example              # 环境变量模板(复制为 .env)
├── tests/
│   ├── *.spec.ts             # 测试文件
│   ├── ngcom.setup.ts        # ABO 登录 setup
│   ├── admin.setup.ts        # Admin 登录 setup
│   ├── pages/                # Page Object(ABO 页面)
│   ├── helpers/              # 接口读取、日期、付款、房间相关的公共函数
│   └── data/                 # 各模块的测试数据和固定文案(可用环境变量覆盖)
├── utils/
│   ├── ngcomLogin.ts         # ABO 登录、切换 tab、关闭阻挡弹窗
│   ├── adminAuth.ts          # Admin 登录状态文件路径
│   └── login.ts              # Azure AD 登录(EVN-T205 使用)
├── bug-reports/              # 缺陷报告和测试总结(Markdown)
├── dashboard/                # 本地测试 Dashboard(独立项目)
├── playwright/.auth/         # 保存的登录状态(自动生成,不提交)
├── playwright-report/        # HTML 报告(自动生成,不提交)
└── test-results/             # 失败截图、视频、trace(自动生成,不提交)
```

---

## 2. 环境搭建与配置 (Environment Setup)

### 2.1 前置环境

| 项目 | 要求 | 说明 |
|---|---|---|
| Node.js | **18 以上**(LTS) | 维护者本机用的是 v24.19.0。项目里没有锁定版本(没有 `engines` / `.nvmrc`) |
| npm | 随 Node.js 安装 | 本机 11.17.0 |
| 操作系统 | Windows(PowerShell)已验证 | macOS / Linux 也可以运行,命令需改成 bash 写法 |
| 网络 | 能访问 QA 环境 | `ngcom.qa.amway.co.jp`、`admin-qa.jp-preprod.ngcom.amway.net` |
| 手机 | 装有 Microsoft Authenticator | 只在跑 Admin 用例、第一次登录时需要 |

### 2.2 安装依赖

```powershell
cd C:\Users\User\test\playwright-tests     # 换成你自己的路径
npm install                                # 安装 @playwright/test、typescript、dotenv
npx playwright install chromium            # 安装浏览器(只用到 Chromium)
```

> 如果 Node.js 没有加入 PATH,先执行 `$env:Path = "C:\Users\User\nodejs;$env:Path"`(按实际安装路径修改)。

安装后可以确认一下:

```powershell
npx playwright --version   # 应为 1.47 以上
npx tsc --noEmit           # 类型检查,没有输出即表示通过
```

### 2.3 配置 `.env`

```powershell
copy .env.example .env     # Windows
# cp .env.example .env     # macOS / Linux
```

然后编辑 `.env`,填入账号密码。**`.env` 已在 `.gitignore` 中排除,不要提交到版本库,也不要把账号写进代码里。**

**必填**

| 变量 | 用途 |
|---|---|
| `NGCOM_USERNAME` / `NGCOM_PASSWORD` | ABO 前台登录(所有 `NGCOM-*` 用例) |
| `TEST_USERNAME` / `TEST_PASSWORD` | Admin 后台 Azure AD 登录(Admin 用例和 EVN-T205) |

**地址(一般保持默认)**

| 变量 | 默认值 |
|---|---|
| `NGCOM_BOOKING_URL` | `https://ngcom.qa.amway.co.jp/business/events/booking` |
| `BASE_URL` | `https://admin-qa.jp-preprod.ngcom.amway.net` |
| `LOGIN_URL` | Admin 登录页(可留空,脚本会自动判断) |
| `FACILITY_BOOKING_URL` | Admin 的 Facility Booking 页 |

**开关:无**

`tests/` 代码里已经**没有任何**控制"跑不跑"的环境变量开关。以下变量都已删除,设置它们不会有任何效果:`EVN337_ALLOW_PAYMENT`、`COMBINE_DELETE_ENABLED`、`NGCOM_RUN_DESTRUCTIVE_TESTS`、`EVN426_ALLOW_WRITE`、`EVN479_ALLOW_WRITE`、`ROOM_ACTIVE_BOOKING_ENABLED`、`EVN64_IMAGE_UPLOAD_ENABLED`。对应的用例现在**每次都会运行**(见 [3.5](#35-会创建或修改-qa-数据--执行付款的测试)):

| 原开关 | 现在的情况 |
|---|---|
| `EVN479_ALLOW_WRITE` | EVN-479 TC3–TC6、TC8 每次都会创建 Closure(TC4 关闭整个 Facility 一天),`afterEach` 删除并验证 |
| `ROOM_ACTIVE_BOOKING_ENABLED` | Room Management 第 15、18 条每次都会运行。依赖的功能还没上线,**预计会失败**;运行时会在 ABO 前台为测试 Room 创建一个预订,**没有代码取消这个预订** |
| `EVN64_IMAGE_UPLOAD_ENABLED` | EVN-64「Facility Photo Upload」组(TC4 / TC5)每次都会运行。功能在 QA 上还不能用,**预计会失败**;TC4 会新建一个无法删除的 Facility(只能停用) |

> Combine Room 第 18、20 条是写死跳过的(`test.skip(true, ...)`),不受环境变量控制,功能上线后需要改代码。`bug-reports/EVN-337-test-summary.md` 和 `README.old.md` 里提到的开关是历史记录。

**其他**

| 变量 | 说明 |
|---|---|
| `NGCOM_TEST_CARD_CVV` | Veritrans 已保存卡的 CVV,未设置时默认 `123` |
| `SLOWMO` | 每个浏览器操作放慢的毫秒数,演示时用,例如 `500` |

> 各模块还有一些可以覆盖测试数据的变量(房间、设施、日期偏移等),例如 `EVN392_FACILITY_ID`、`EVN337_ROOM_ID`。完整列表见 `tests/data/*.data.ts`,每个变量旁边都有说明。

### 2.4 登录状态(storageState)

为了不让每个用例都重新登录,项目用 Playwright 的 **setup project** 先登录一次,把 cookies 保存到文件里,后续用例直接复用:

| setup | 保存位置 | 被谁复用 | 说明 |
|---|---|---|---|
| `tests/ngcom.setup.ts` | `playwright/.auth/ngcom.json` | `chromium-ngcom` | 全自动。登录失败时会自动重试 |
| `tests/admin.setup.ts` | `playwright/.auth/admin.json` | `chromium-admin` | **需要人工操作**,见下方 |

- 这两个 setup 会在对应用例运行前**自动执行**,不需要单独运行。
- `playwright/.auth/` 里是会话凭据,已在 `.gitignore` 中排除。

**Admin 登录(MFA)**

Admin 账号开启了 Microsoft Authenticator 数字匹配,脚本无法自动批准:

1. 第一次跑 Admin 用例时,会弹出一个**有界面的浏览器**,自动填好账号密码。
2. 浏览器上会显示一个数字,在手机 Authenticator 上输入这个数字并批准(最多等 5 分钟)。
3. 登录成功后保存到 `playwright/.auth/admin.json`,之后会话有效期内都会直接复用,不用再批准。

> 会话过期后,下次运行会再弹出浏览器要求批准。如果自动填写失败,也可以在弹出的浏览器里手动完成登录。

---

## 3. 如何运行测试 (How to Run Tests)

### 3.1 先了解 5 个 project

`playwright.config.ts` 按登录方式把用例分成 5 个 project。**运行时请务必指定 `--project`**,否则同一个文件可能会被多个 project 匹配,或者走错误的登录方式。

| project | 包含的文件 | 依赖的 setup |
|---|---|---|
| `chromium-ngcom` | `tests/NGCOM-*.spec.ts`(ABO 前台,8 个文件) | `ngcom-setup` |
| `chromium-admin` | `EVN-64`、`EVN-141`、`EVN-426`、`EVN-479`、`Admin-Room-Management`、`Admin-Combine-Room-Management` | `admin-setup`(需 MFA) |
| `chromium` | 其余文件,目前是 `EVN-T205.spec.ts` | 无 |
| `ngcom-setup` / `admin-setup` | 登录 setup | 由上面两个 project 自动调用 |

> 不指定 `--project` 时(包括 `npx playwright test` 和 `npm test`),会运行**所有 project 的所有文件**,其中包括会真实付款的 `NGCOM-BookAndPay`、EVN-337 TC5、My Bookings 取消用例,以及会新建 Facility / Closure 的 Admin 用例。每个文件会产生什么数据见 [3.5](#35-会创建或修改-qa-数据--执行付款的测试)。

### 3.2 推荐的运行参数

```powershell
--workers=1 --retries=0
```

- `--workers=1`: 本地配置**没有限制 worker 数**,不同文件会并行跑。用例都操作同一个 QA 环境和账号,并行跑容易互相影响(例如抢同一个时段、同时修改同一个 Fixture Facility)。
- `--retries=0`: 配置默认会**失败重试**:本地 1 次,CI(设置了 `CI` 环境变量)2 次。调试和出报告时关掉重试,看到的才是真实结果。**更重要的是,重试会把写数据的用例整条重跑**:付款用例重试一次就会**再付一次款**,创建类用例会再建一份数据(EVN-64 会多出一个删不掉的 Facility)。

### 3.3 常用命令

**跑整个 project**

```powershell
# ABO 前台全部(包括真实付款:NGCOM-BookAndPay、EVN-337 TC5、My Bookings 取消用例,见 3.5)
npx playwright test --project=chromium-ngcom --workers=1 --retries=0

# Admin 后台全部(会在 QA 新建 / 修改 / 删除数据,EVN-64 会留下删不掉的 Facility,需要 MFA)
npx playwright test --project=chromium-admin --workers=1 --retries=0
```

**跑单个文件**

```powershell
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --workers=1 --retries=0
npx playwright test tests/EVN-141.spec.ts --project=chromium-admin --workers=1 --retries=0
npx playwright test tests/EVN-T205.spec.ts --project=chromium
```

**按名字跑单个或几个用例**(`-g` 支持正则)

```powershell
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case 2"
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [1-4]"
```

**看着浏览器跑 / 调试**

```powershell
# 弹出浏览器
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --headed

# UI 模式:可以逐个点选用例、看每一步的截图和 DOM(推荐日常调试)
npx playwright test --project=chromium-ngcom --ui

# 调试模式:Playwright Inspector,单步执行
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --debug

# 演示时放慢操作(只在当前终端生效)
$env:SLOWMO = "500"; npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --headed
Remove-Item Env:SLOWMO   # 用完恢复
```

**只列出用例,不运行**

```powershell
npx playwright test --list --project=chromium-ngcom --project=chromium-admin
```

### 3.4 npm scripts

| 命令 | 等同于 |
|---|---|
| `npm test` | `playwright test`(**会跑所有 project 的所有文件,包括 Admin 和真实付款的用例**,并使用配置默认的重试和 worker;日常请改用上面带 `--project` 的命令) |
| `npm run test:headed` | `playwright test --headed` |
| `npm run test:debug` | `playwright test --debug` |
| `npm run test:ui` | `playwright test --ui` |
| `npm run report` | `playwright show-report` |
| `npm run demo:equipment` | 有界面运行 EVN-141(Admin) |
| `npm run demo:facility` | 有界面运行 EVN-64(Admin) |
| `npm run demo:room` | 有界面运行 Admin-Room-Management |
| `npm run demo:combine` | 有界面运行 Admin-Combine-Room-Management |

`demo:*` 已带 `--workers=1 --retries=0`,可以继续追加参数,例如 `npm run demo:equipment -- -g "3. Add New Equipment"`。

### 3.5 会创建或修改 QA 数据 / 执行付款的测试

这些用例**没有开关,也不会默认跳过**,每次运行都会执行。在 QA 上创建、修改测试数据是允许的,但跑之前请先看下面的表,了解会留下什么、会不会付款、会不会影响别人。

**图例**
- 💳 **真实付款**:会在 QA 上用测试卡完成一次 Veritrans 付款。
- ✅ **清理会验证**:清理后会通过 API 确认结果;失败时报告里加 `CLEANUP NEEDED` 注释并打印到控制台(**不会让用例失败**)。
- ⚠️ **只尝试清理**:会发删除请求,但不检查结果;失败时**没有任何提示**。
- ❌ **无法完全清理**:后端不支持删除,或者代码里没有清理。
- 👥 **可能影响其他 QA 用户**。

**ABO 前台(`chromium-ngcom`)**

| 文件 / 用例 | 实际操作 | 数据 / 付款 | 清理方式 | 清理是否验证 | 清理失败时 |
|---|---|---|---|---|---|
| `NGCOM-BookAndPay`(1 条) | 预订 Jaya Meeting Room 并用测试卡付款,再到予約一覧核对 | 💳 创建 1 个**已付款**预订 | ❌ **没有清理代码** | — | 预订一直留在 QA,需要手动去「予約一覧」取消。预订号打印在控制台 |
| `NGCOM-EVN-337` TC1–TC4 | 每条走到结账页(点一次「チェックアウト」) | 每条创建 1 个**未付款**预订,TC2 / TC3 会占用时段 | ❌ 代码没有清理。注释说系统会自动释放,**未验证** | — | 预订号打印在控制台并附到报告 |
| `NGCOM-EVN-337` TC5–TC7 | TC5 付款;TC6、TC7 在同一页面检查感谢页和预订详情(serial,TC5 失败则后两条跳过) | 💳 创建 1 个**已付款**预订 | 付款组 `afterAll` 以 ABO 身份到预订详情页取消(TC5 出错时也会尝试) | ✅ 轮询预订状态 | `CLEANUP NEEDED`。**这段取消代码还没有在 QA 上完整跑通过** |
| `NGCOM-MyBookings`「确认取消预订后…」 | 自建预订并付款 → 打开详情页 → 取消 → 断言已取消 | 💳 创建 1 个**已付款**预订,然后取消 | 用例本身取消;中途失败时 `afterEach` 再尝试取消 | ✅ 轮询预订状态 | `CLEANUP NEEDED`。**未在 QA 上完整跑通过** |
| `NGCOM-MyBookings` 其他 11 条 | 读取「今後の予約」/「過去の予約」;「取消弹窗」那条会打开第一张卡片的取消入口再点 Nevermind | 预期不写数据,但**没有拦截写请求** | — | — | — |
| `NGCOM-BookARoom` / `NGCOM-EVN-292` | 搜索、筛选、跳转 | **未确认是否只读**:没有拦截写请求 | — | — | — |
| `NGCOM-EVN-PAYMENT`(TC1–TC31) | ABO Payment Module:付款方式、银行卡、会话、数据验证、重新付款。卡资料只从 `.env`(`NGCOM_CARD_*`)读取 | 每条(TC1/2/4/6 共用 1 个)创建 1 个**未付款**预订(TC14/15/16/19 不在 QA 执行);TC9/10/11/20/21/25/26/28–31 💳 各**成功付款 1 次**;TC10/13/15/17/18/27–31 用 Medium Risk 卡产生**失败付款记录** | 已付款预订:`afterEach` 以 ABO 身份取消(全额退款);未付款预订无法由 ABO 取消 | ✅ 轮询 payStatus / 预订状态 | `CLEANUP NEEDED`(未付款预订会一直留在 QA) |

**Admin 后台(`chromium-admin`)**

| 文件 / 用例 | 实际操作 | 数据 | 清理方式 | 清理是否验证 | 清理失败时 |
|---|---|---|---|---|---|
| `EVN-141`(11 条) | 新建 / 编辑 / 停用 / 删除 `AUTO-EVN141-` Equipment;第 7、9、11 条还会新建一个使用该 Equipment 的 Room | 创建 Equipment / Room | `afterEach` 通过 API 删除(先 Room 再 Equipment) | ⚠️ 不检查删除结果 | 没有提示,数据可能残留 |
| `Admin-Room-Management`(18 条) | 新建 / 编辑 / 停用 / 删除 `AUTO-ROOM-` Room;第 16、17 条删除自己建的 Room | 创建 Room / Combined Room | `afterEach` 通过 API 删除 | ⚠️ 错误被 `.catch(() => {})` 忽略 | 没有提示 |
| `Admin-Combine-Room-Management`(20 条) | 新建组成 Room 和 Combined Room;第 19 条删除自己建的 Combined Room | 创建 Room / Combined Room | `beforeAll` 删除上次残留的 `AUTO-ROOM-CMB-` 数据;`afterEach` 删除本次数据 | ⚠️ 错误被忽略 | 没有提示;下次运行的 `beforeAll` 会再尝试删除残留 |
| `EVN-64` TC2 | 每次运行新建一个 `AUTO-EVN64-` Facility | 创建 Facility | `afterEach` 尝试**停用**(后端无法删除 Facility) | ⚠️ 停用错误被忽略 | ❌ **Facility 会永久留在 QA**(停用状态) |
| `EVN-64` 其他用例 | 修改一个固定的 Fixture Facility(营业时间、状态等),必要时新建它。不再创建 Room(原 TC13 已移除) | 修改 Fixture | `afterEach` 把 Fixture 恢复为 Active;`beforeAll` 仍会删除旧运行遗留的 `AUTO-EVN64-ROOM-` Room | ⚠️ 错误被忽略 | 没有提示 |
| `EVN-64` TC4 / TC5 | 照片上传。功能在 QA 上还不能用,**预计失败** | TC4 会新建 Facility | 同 TC2 | ⚠️ | ❌ 同 TC2 |
| `EVN-426` TC8 / TC10 | 各建 1 个免费 Internal Use 预订(`AUTO-EVN426-`);TC10 在测试中取消它 | 创建 / 取消预订(不付款) | `afterEach` 通过 Admin 页面取消仍未取消的预订 | ✅ 轮询状态 | `CLEANUP NEEDED`。取消确认按钮文字是**假设值**,未在 QA 确认 |
| `EVN-479` TC3–TC6 / TC8 | 各建 1 个 Closure(`AUTO-EVN479-`),日期选在 60 天后无预订、无 Closure 的一天 | 创建 Closure | `afterEach` 通过 API 删除 | ✅ 删除后按 reason 查询确认 | `CLEANUP NEEDED` |
| `EVN-479` **TC4** 👥 | 为**整个 Facility** 建一天的 Closure | 同上 | 同上 | ✅ | **清理完成前,其他 QA 用户无法预订该 Facility 当天的任何房间**。清理失败时影响会一直持续 |
| `Admin-Room-Management` 第 15、18 条 | 新建 Room,在 ABO 前台为它创建一个预订(选择器按设计稿假设),再尝试停用 / 删除 Room。功能未上线,**预计失败** | 创建 Room;创建 ABO 预订 | `afterEach` 只删除 Room | ❌ **没有代码取消这个预订** | 预订会留在 QA |

**会拦截写请求的文件 / 用例**(已在代码中确认)
- `NGCOM-EVN-311`:所有非 GET 的 `/api/` 请求都被中止,并断言没有写请求。
- `NGCOM-booking-flow`、`NGCOM-EVN-392`:所有非 GET 的 combookingas 请求都被中止。
- `EVN-T205`:所有 `/api/` 请求被替换成 500 响应。
- `EVN-426` 和 `EVN-479` 中的只读用例:用 `guardWrites` 中止写请求,并断言没有写请求。
- `NGCOM-EVN-337` TC1–TC4:只放行结账流程需要的请求(会创建未付款预订),其他写请求被中止。

**尚未验证的行为**
- EVN-337 TC1–TC4 创建的未付款预订是否真的会被系统自动释放。
- EVN-337 付款组和 My Bookings 的自动取消能否在 QA 上成功执行(这部分代码写完后,QA 登录一直返回 504,还没完整跑过)。
- 取消后预订的实际状态值:代码按 `cancelled` 判断,这是推测值,可用 `EVN337_CANCELLED_STATUS` 覆盖。
- 取消后是否全额退款:代码没有断言退款金额。
- `NGCOM-BookARoom` 和 `NGCOM-EVN-292` 运行时是否真的不写数据。

#### 运行 / 排除特定用例

**始终加 `--workers=1 --retries=0`**(原因见 [3.2](#32-推荐的运行参数))。尤其是 💳 付款用例:默认的 1 次重试会在失败时**再付一次款**。每次付款能否被取消,取决于那一轮的 `afterAll` / `afterEach` 是否执行成功,这一点**没有验证过**。

```powershell
# 只跑 EVN-337 的结账用例(创建未付款预订,不付款)
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [1-4]:"

# 只跑 EVN-337 的付款用例(💳 真实付款,afterAll 尝试取消)
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [5-7]:"

# My Bookings:排除取消用例(不付款)
npx playwright test tests/NGCOM-MyBookings.spec.ts --project=chromium-ngcom --workers=1 --retries=0 --grep-invert "确认取消预订后"

# 跑 ABO 前台全部,但排除 BookAndPay(它的 describe 名是「NGCOM Room Booking - 预订并支付」)
npx playwright test --project=chromium-ngcom --workers=1 --retries=0 --grep-invert "预订并支付"

# 不想付款时:按文件分开跑,并在付款文件上排除付款用例(每条都已用 --list 确认过)
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 -g "Test Case [1-4]:"
npx playwright test tests/NGCOM-MyBookings.spec.ts --project=chromium-ngcom --workers=1 --retries=0 --grep-invert "确认取消预订后"
# 其余 ABO 文件(不包含 BookAndPay / EVN-337 / MyBookings)
npx playwright test tests/NGCOM-BookARoom.spec.ts tests/NGCOM-EVN-292.spec.ts tests/NGCOM-booking-flow.spec.ts tests/NGCOM-EVN-392.spec.ts tests/NGCOM-EVN-311.spec.ts --project=chromium-ngcom --workers=1 --retries=0

# 跑 EVN-479,但不跑创建 Closure 的用例(只跑 TC1 / TC2 / TC7)
npx playwright test tests/EVN-479.spec.ts --project=chromium-admin --workers=1 --retries=0 -g "Test Case [127]:"

# 跑 Room Management,但不跑功能未上线的第 15、18 条
npx playwright test tests/Admin-Room-Management.spec.ts --project=chromium-admin --workers=1 --retries=0 --grep-invert "1[58]\. Prevent Room"

# 跑 EVN-64,但不跑会新建 Facility 的 TC2 和照片上传组
npx playwright test tests/EVN-64.spec.ts --project=chromium-admin --workers=1 --retries=0 --grep-invert "2\. Create New Facility|Facility Photo Upload"
```

> `-g` / `--grep-invert` 匹配的是**用例完整标题**(包括文件名和 describe 名),写正则时要注意不要误伤别的文件。例如 `"Test Case [5-7]:"` 在不限定文件时,也会匹配 `NGCOM-EVN-311` 的 TC5–TC7(那几条是只读的);`"^2\. "` 匹配不到任何 EVN-64 用例,因为标题不以编号开头。**排除前先加 `--list` 确认剩下哪些用例。**

跑完后,在 HTML 报告里搜索 `CLEANUP NEEDED`,并检查控制台打印的 予約ID / 注文ID / Closure ID。标 ⚠️ 和 ❌ 的数据不会出现在 `CLEANUP NEEDED` 里,需要按前缀(`AUTO-EVN141-`、`AUTO-ROOM-`、`AUTO-EVN64-`、`AUTO-EVN479-`、`AUTO-MYBOOKINGS-CANCEL`、`EVN-337`)到 QA 上检查。

---

## 4. 测试报告及日志 (Test Reports & Artifacts)

### 4.1 HTML 报告

每次运行后自动生成(配置里的 reporter 是 `html` + `list`,不会自动打开浏览器):

| 内容 | 位置 |
|---|---|
| HTML 报告 | `playwright-report/index.html` |
| 失败截图、视频、错误上下文 | `test-results/<用例目录>/`(`test-failed-1.png`、`video.webm`、`error-context.md`) |

```powershell
npx playwright show-report        # 或 npm run report
```

- **每次运行都会覆盖** `playwright-report/` 和 `test-results/`。要保留某次结果,先把这两个文件夹复制出来。
- 报告里每个用例都有附件(Attachments),比如创建的预订 ID、接口返回的状态、点击前后的状态对比,排查失败时先看这里。
- 用例的**注释(Annotations)**也会显示在报告里,例如 `Final result: Fail` 说明为什么自动化通过但最终结果记为失败。

截图和视频的保存规则(`playwright.config.ts`):

| 项目 | 设置 | 含义 |
|---|---|---|
| `screenshot` | `only-on-failure` | 只在失败时截图 |
| `video` | `retain-on-failure` | 只保留失败用例的视频 |
| `trace` | `on-first-retry` | 只在**第一次重试**时录 trace |

### 4.2 Trace Viewer

因为 trace 只在重试时录制,用推荐的 `--retries=0` 运行时不会生成 trace。需要 trace 时加 `--trace on`:

```powershell
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --workers=1 --retries=0 --trace on
npx playwright show-trace test-results\<用例目录>\trace.zip
```

也可以在 HTML 报告里点用例的 Trace 直接打开。

### 4.3 缺陷报告 (`bug-reports/`)

| 文件 | 内容 |
|---|---|
| `EVN-337-bugs.md` | 结账页 BUG-1 ~ BUG-6(BUG-3 已撤回) |
| `EVN-337-test-summary.md` | EVN-337 的 9 个用例最终结果、覆盖范围、运行命令、QA 上产生的预订 ID |
| `Admin-Room-Management-bugs.md` | 房间管理 BUG-1 ~ BUG-3 |
| `Admin-Combine-Room-Management-bugs.md` | 合并房间 BUG-4(BUG-3 已撤回) |

每个 Bug 包含:标题(中英文)、环境、复现步骤、期望结果、实际结果、证据(断言输出、截图路径、请求和响应、相关 ID)。

> **自动化结果 ≠ 最终结果**: 有的用例因为无法自动验证(例如要等 30 分钟、要看邮箱),在 Playwright 里显示 passed 或 skipped,但最终结果是 Fail。以 `bug-reports/*-test-summary.md` 和用例里的 `Final result` 注释为准。

### 4.4 控制台日志

想保留完整输出时,可以重定向到文件:

```powershell
npx playwright test tests/NGCOM-EVN-337.spec.ts --project=chromium-ngcom --workers=1 --retries=0 *> evn337-run.txt
```

EVN-337 运行时会在控制台打印每个创建的预订(`[EVN-337] TC1: 予約ID ... / 注文ID ...`),方便之后在 QA 上核对和清理(TC1–TC4 的未付款预订没有清理代码,见 [3.5](#35-会创建或修改-qa-数据--执行付款的测试))。

---

## 5. 如何维护与新增用例 (How to Maintain & Add Test Cases)

### 5.1 新建一个 spec 文件

**第 1 步:按命名规则放进正确的 project**

project 是按**文件名**分配的,文件名决定了用哪个登录:

| 测试对象 | 文件名 | 会进入的 project |
|---|---|---|
| ABO 前台 | `tests/NGCOM-<需求号>.spec.ts`,例如 `NGCOM-EVN-400.spec.ts` | `chromium-ngcom`(自动复用 ABO 登录) |
| Admin 后台 | 需要在 `playwright.config.ts` 的 `chromium-admin.testMatch` 里加上,**并且**加进 `chromium.testIgnore` | `chromium-admin` |
| 其他 | 不以 `NGCOM-` 开头,且没有被排除的文件 | `chromium` |

> Admin 新文件如果忘了改 config,会落进 `chromium` project,在那里没有登录状态,用例会失败。

**第 2 步:按现有结构拆文件**

```
tests/
├── NGCOM-EVN-400.spec.ts      # 只放用例和断言
├── pages/XxxPage.ts           # 页面元素定位和操作(继承 AboBasePage)
├── data/evn400.data.ts        # 测试数据、固定文案,可被环境变量覆盖
└── helpers/xxx.ts             # 读接口、日期计算等可复用的函数
```

**第 3 步:最小模板(ABO 前台)**

```ts
import { test, expect } from '@playwright/test';
import { ngcomLoginAndNavigate } from '../utils/ngcomLogin';
import { AboBasePage } from './pages/AboBasePage';
import { EVN400_DATA } from './data/evn400.data';

const NGCOM_BOOKING_URL = process.env.NGCOM_BOOKING_URL || 'https://ngcom.qa.amway.co.jp/business/events/booking';

test.describe('EVN-400 [ABO] Some Page', () => {
  test.describe.configure({ timeout: 3 * 60 * 1000 });   // QA 偏慢,给足超时

  test.beforeEach(async ({ page }) => {
    await AboBasePage.dismissConsentOverlay(page);       // 自动关闭会挡住点击的 GDPR 弹窗
    await ngcomLoginAndNavigate(page, NGCOM_BOOKING_URL); // 复用登录;失效时自动重新登录
  });

  test('Test Case 1: <需求里的 Test Scenario 名称>', async ({ page }) => {
    // ...
  });
});
```

**第 4 步:写完先自检**

```powershell
npx tsc --noEmit                                                     # 类型检查
npx playwright test tests/NGCOM-EVN-400.spec.ts --project=chromium-ngcom --list    # 确认用例能被识别
npx playwright test tests/NGCOM-EVN-400.spec.ts --project=chromium-ngcom --workers=1 --retries=0
```

### 5.2 编写规范

**用例命名**
- 格式: `Test Case <编号>: <需求里的 Test Scenario 原文>`,和需求表一一对应,方便对照结果、用 `-g` 单独运行。

**元素定位(优先级从高到低)**
1. `getByTestId('...')`:页面基本都有 `data-testid`,最稳定。确认过的 testid 写在 Page Object 的注释里。
2. `getByRole('button', { name: '...' })`:按无障碍名称定位,适合没有 testid 的按钮和链接。
3. `getByText(..., { exact: true })`:只在前两种都不行时使用,并且要精确匹配。
4. **不要**用 CSS class(带随机后缀,如 `button_Gtrdj`)或 XPath 位置。

**等待**
- 用 `expect(...).toBeVisible()` / `toHaveText()` / `expect.poll()` 自动等待,**不要用** `waitForTimeout` 固定等待。
- 页面变化依赖接口时,先 `page.waitForResponse(...)`,再做断言,避免拿旧数据断言。

**预期值**
- 预期值来自**需求**或**接口数据**,不要照抄页面当前显示的内容。例如价格从 `GET /resources/{id}` 读取,日期按"今天 + N 天"计算。
- 不要为了让用例通过而放宽断言。发现与需求不符时,让用例失败,或者用 `expect.soft` 记录,并写进 `bug-reports/`。

**测试数据**
- 账号密码只放 `.env`,代码里不出现。
- 房间、设施、日期等放在 `tests/data/*.data.ts`,并允许用环境变量覆盖,例如 `process.env.EVN400_ROOM_ID || '默认值'`。
- 不要硬编码日期或时段,用"今天 + N 天"加接口查询可预约的时段。

**不产生意外数据**
- 只读用例用 `page.route` 拦截所有非 GET 的 `/api/combookingas/**` 请求(写法见 `NGCOM-booking-flow.spec.ts` 和 `NGCOM-EVN-392.spec.ts`),并断言没有写请求。只在注释里写"只读"不算数(例如 `NGCOM-EVN-292` 目前就没有拦截)。
- 必须写数据的用例:在文件开头注释里写清楚会产生什么数据,把创建的 ID 打印到控制台,并附到报告里(`test.info().attach`)。
- 写数据的用例**只操作自己建的数据**,并在 `afterEach` / `afterAll` 里清理。清理后用 API 确认结果,失败时加 `CLEANUP NEEDED` 注释(写法见 `EVN-426.spec.ts`、`EVN-479.spec.ts`)。不要用 `.catch(() => {})` 把清理错误吞掉。
- 无法清理的数据(例如 Facility 只能停用)和真实付款,要在文件注释和 [3.5](#35-会创建或修改-qa-数据--执行付款的测试) 里写明。
- 新建的测试数据名称加前缀,例如 `AUTO-ROOM-RM-<时间戳>`,便于识别和清理。

### 5.3 `test.skip()` 的使用标准

**跳过时必须写原因**,原因会显示在报告里。项目里用到了 4 种情况:

| 情况 | 写法 | 例子 |
|---|---|---|
| 会写真实数据 | 不加开关:用例只操作自己建的数据(带 `AUTO-` 前缀),在 `afterEach` / `afterAll` 中清理并验证,失败时加 `CLEANUP NEEDED` 注释。不想跑时用 `-g` / `--grep-invert` 在命令行排除(见 [3.5](#35-会创建或修改-qa-数据--执行付款的测试)) | EVN-426 TC8 / TC10、EVN-479 TC3–TC6 / TC8、My Bookings 取消预订 |
| 功能还没上线 | 现在**不加开关、不跳过**:用例照常运行,功能上线前会失败。在报告里加注释说明原因(见下方),或者在命令行排除 | Room Management 第 15、18 条、EVN-64 TC4 / TC5 |
| 自动化做不了,需要人工 | `test.skip(true, '原因')` + 注释写最终结果 | EVN-337 TC8(邮件) |
| 运行时才知道能不能测 | 在用例里判断后 `test.skip(true, '原因')` | My Bookings 详情页未开放时 |

**需要人工判定结果时**,加注释记录最终结果,让报告里能看到:

```ts
test.info().annotations.push({ type: 'Final result: Fail (manual)', description: '原因、Bug 编号' });
test.skip(true, '原因');
```

**整组跳过**(只在确实无法执行时使用,例如依赖人工操作):

```ts
test.describe('... manual checks', () => {
  test.skip(true, '原因');
  // ...
});
```

> 区分 **Skip** 和 **Blocked**: Skip 表示按设计不跑(需要人工、无法模拟);Blocked 表示缺少前置条件(缺测试数据、依赖的功能没好)。两种都要在 `bug-reports/*-test-summary.md` 里写明。

### 5.4 页面改版后怎么维护

1. 用例失败时,先看 `test-results/<用例>/error-context.md` 里的页面快照,确认是页面变了还是真的有 Bug。
2. 页面变了 → 只改 `tests/pages/` 里对应的 Page Object,用例文件一般不用动。
3. 文案变了 → 改 `tests/data/*.data.ts` 里的 `*_TEXT`。
4. 测试数据没了(例如房间被删除) → 用环境变量指向新的数据,或者更新 data 文件里的默认值。

---

## 6. 他人使用指南 (Team Collaboration / Usage Guide)

### 6.1 第一次上手(约 15 分钟)

```powershell
# 1. 拉代码并进入目录
git clone <仓库地址> playwright-tests
cd playwright-tests

# 2. 安装依赖和浏览器
npm install
npx playwright install chromium

# 3. 配置账号(向负责人要 QA 测试账号,不要用个人账号)
copy .env.example .env
notepad .env          # 填 NGCOM_USERNAME / NGCOM_PASSWORD;要跑 Admin 再填 TEST_USERNAME / TEST_PASSWORD

# 4. 确认能编译、能识别用例
npx tsc --noEmit
npx playwright test --list --project=chromium-ngcom

# 5. 先跑一个只读的小套件,确认登录和环境都正常(不会产生任何 QA 数据)
npx playwright test tests/NGCOM-EVN-392.spec.ts --project=chromium-ngcom --workers=1 --retries=0

# 6. 看报告
npx playwright show-report
```

第 5 步会先自动跑 `ngcom-setup` 登录,然后运行 6 个用例。目前有 3 个已知失败(分享无效、地图加载失败、房间类型筛选不生效),这是 QA 环境的 Bug,不是环境配置问题。

### 6.2 团队约定

| 约定 | 原因 |
|---|---|
| **不要提交** `.env`、`playwright/.auth/`、`playwright-report/`、`test-results/` | 包含账号或会话凭据;报告每次都会重新生成。这些已在 `.gitignore` 中 |
| 运行时始终加 `--project` 和 `--workers=1 --retries=0` | 见 [3.2](#32-推荐的运行参数)。默认重试会让付款用例重复付款 |
| 会写数据的套件,跑之前在群里说一声 | 大家共用同一个 QA 环境和账号,同时跑会抢时段、互相改数据。**EVN-479 TC4 会关闭整个 Facility 一天**,清理前其他人订不了 |
| 不要手动操作自动化建的数据 | 带 `AUTO-` 前缀的房间 / 预订 / Closure 由用例自己清理,手动改动会让清理失败 |
| 不要运行 `NGCOM-BookAndPay.spec.ts`,除非确实需要真实付款 | 它没有开关、没有清理,每次运行都会留下一个已付款预订 |
| 跑完写数据的套件后,检查报告里有没有 `CLEANUP NEEDED` | 只有 EVN-337 付款组、My Bookings 取消用例、EVN-426、EVN-479 会报告清理失败。EVN-141、Room / Combine Room、EVN-64 清理失败时**不会提示**,需要按 `AUTO-` 前缀到 QA 上检查;EVN-64 TC2 的 Facility 删不掉 |
| 发现 Bug 写进 `bug-reports/`,格式参考现有文件 | 统一记录,方便和开发对接 |
| 改了 `tests/pages/` 的公共 Page Object,把用到它的套件都跑一遍 | 多个套件共用同一个 Page Object |

### 6.3 常见问题

| 问题 | 原因 / 解决 |
|---|---|
| `NGCOM username or password not found` | `.env` 里没有填 `NGCOM_USERNAME` / `NGCOM_PASSWORD`,或者 `.env` 不在项目根目录 |
| ABO 登录后又回到 "Unauthorized access" 页 | QA 偶发问题,`ngcomLoginAndNavigate` 会自动重试。仍失败时删除 `playwright/.auth/ngcom.json` 再跑 |
| 跑 Admin 用例时弹出浏览器停着不动 | 在等你批准手机上的 Authenticator(最多 5 分钟) |
| Admin 用例全部报登录失败 | 会话过期,删除 `playwright/.auth/admin.json` 后重新跑,重新批准 MFA |
| 点击被挡住 / 超时,截图里有 Cookie 同意弹窗 | 用例的 `beforeEach` 里漏了 `AboBasePage.dismissConsentOverlay(page)` |
| 偶发超时 | QA 环境偏慢。先用 `--retries=0` 单独重跑一次确认;稳定复现再排查 |
| 用例找不到预约时段 / 房间 | 测试数据被别人改了,或者时段被占。用 `tests/data/*.data.ts` 里的环境变量换一个房间或日期 |
| `npm test` 弹出 Admin 浏览器 | `npm test` 会跑所有 project(包括真实付款的用例),改用带 `--project=chromium-ngcom` 的命令 |
| PowerShell 提示找不到 `npx` | Node.js 没加入 PATH,见 [2.2](#22-安装依赖) |

### 6.4 本地 Dashboard(可选)

`dashboard/` 是一个独立的本地 Web 工具,用来浏览已注册的测试模块和运行记录。它是单独的 Node 项目,需要单独安装:

```powershell
cd dashboard
npm install
npm run server      # Express 后端,只监听 127.0.0.1(端口默认 4000,可用 DASHBOARD_PORT 修改)
npm run dev         # 另开一个终端: 前端开发服务器(Vite)
```

不使用 Dashboard 时可以忽略这个目录,不影响测试运行。
