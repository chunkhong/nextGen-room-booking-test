# Playwright 自动化测试项目

本项目使用 [Playwright](https://playwright.dev/) + TypeScript 编写端到端(E2E)自动化测试用例。

## 目录结构

```
playwright-tests/
├── package.json
├── tsconfig.json
├── playwright.config.ts   # Playwright 全局配置(baseURL、超时、报告等)
├── .env                   # 环境变量(账号密码、URL 等,不提交到版本库)
├── .env.example           # .env 示例文件,团队协作共享
├── .gitignore
├── utils/
│   ├── login.ts           # Azure AD SSO 登录辅助函数(用于 EVN-T205)
│   └── ngcomLogin.ts      # NGCOM 站点自有登录表单辅助函数(用于 NGCOM-MyBookings)
├── tests/
│   ├── EVN-T205.spec.ts          # 测试用例: 保存时服务器 500 报错,表单数据保留
│   └── NGCOM-MyBookings.spec.ts  # 测试用例: Room Booking - My Bookings(予約一覧)
└── README.md
```

## 环境准备

### 1. 安装依赖

```bash
cd playwright-tests
npm install
```

### 2. 安装 Playwright 浏览器内核

```bash
npx playwright install
```

### 3. 配置环境变量

复制 `.env.example` 为 `.env`(项目中已预置好 `.env`,如需修改账号密码或 URL,请直接编辑该文件):

```bash
copy .env.example .env   # Windows
# 或
cp .env.example .env     # macOS / Linux
```

`.env` 文件内容说明:

| 变量名 | 说明 |
| --- | --- |
| `BASE_URL` | 目标系统基础地址 |
| `LOGIN_URL` | 登录页面地址(可选,登录逻辑会自动检测是否处于登录页) |
| `FACILITY_BOOKING_URL` | Facility Booking 页面完整地址(测试目标页) |
| `TEST_USERNAME` | 登录账号 |
| `TEST_PASSWORD` | 登录密码 |

> ⚠️ **注意**:`.env` 文件包含真实账号密码等敏感信息,已在 `.gitignore` 中排除,请勿提交到版本库。

## 运行测试

```bash
# 无头模式运行全部测试
npm test

# 有头模式(可看到浏览器实际操作过程)
npm run test:headed

# 调试模式(单步执行、Playwright Inspector)
npm run test:debug

# UI 模式(可视化测试运行器,推荐日常调试使用)
npm run test:ui

# 仅运行指定测试文件
npx playwright test tests/EVN-T205.spec.ts

# 查看上一次测试的 HTML 报告
npm run report
```

### 在终端中实时演示(以 EVN-141 Equipment 为例)

```powershell
cd C:\Users\User\test\playwright-tests
$env:Path = "C:\Users\User\nodejs;$env:Path"   # 本机 Node.js 未加入 PATH 时需要
$env:SLOWMO = "500"                            # 每个操作放慢 500ms,便于观看(可选)
npm run demo:equipment                         # 弹出浏览器实时执行全部 Equipment 用例

# 只演示某一个用例
npm run demo:equipment -- -g "3. Add New Equipment"
```

演示结束后执行 `Remove-Item Env:SLOWMO -ErrorAction SilentlyContinue` 恢复正常速度
(环境变量只在设置它的那个终端里有效;关闭终端或新开终端后会自动失效)。

## 测试用例说明

### EVN-T205 (ADM-FACILITYMGMT-610) — Preserve Data On Server Error During Save

**场景描述**:在 Facility Booking 页面新增 Facility 时,若保存接口返回 500 服务器错误,页面必须:
1. 展示错误提示(Toast / Error Notice);
2. 保留用户已填写的所有表单数据,不能清空。

**测试步骤**:
1. 自动登录(若检测到跳转至登录页)并导航到 `Facility Booking` 页面;
2. 点击 `Add New Facility` 按钮打开新增表单;
3. 填写 Facility Name、Description、Status、Contact Phone、Address 1、City、State/Province、ZIP 等字段;
4. 使用 `page.route('**/api/**', ...)` 拦截保存请求,模拟服务器返回 500;
5. 点击 `Save` 按钮触发保存;
6. 断言页面展示 500 错误提示;
7. 断言表单各字段数据仍完整保留。

## 常见问题排查

- **元素定位失败 / 断言超时**:由于本测试基于需求描述编写,实际页面 DOM 结构(尤其是下拉框、Toast 提示的具体实现)可能与预期略有差异。若运行失败,建议:
  1. 使用 `npm run test:debug` 或 `npm run test:ui` 单步调试,观察实际页面元素;
  2. 根据实际 DOM 结构调整 `tests/EVN-T205.spec.ts` 中的选择器(如 `getByLabel`、`getByRole` 的名称参数)。
- **登录失败**:检查 `.env` 中账号密码是否正确,或登录页面结构是否与 `utils/login.ts` 中的检测逻辑相符,可按需调整 `performLogin` 函数中的定位方式。
- **500 拦截范围过大**:`**/api/**` 会拦截所有匹配 `/api/` 路径下的请求,若目标系统的保存接口有更明确的路径(例如 `**/api/facility/save`),建议替换为更精确的通配符,避免影响页面其他必要的接口请求(如登录后的用户信息获取等)。

### NGCOM-MyBookings (ngcom.qa.amway.co.jp) — Room Booking / My Bookings(予約一覧)

**场景描述**:验证 NGCOM 站点 Room Booking 模块下 My Bookings(予約一覧)页面的核心功能,
包括: 登录、Tab 切换、今後の予約/過去の予約 区块数据展示,以及依据设计稿预先编写的
Booking Details 详情页与 Cancel Booking 取消预订流程。

**登录说明**:该站点使用自有登录表单(非 Azure AD SSO)。未登录访问业务页面会展示
"Unauthorized access" 拦截页,需点击 "Log in" 跳转到登录页,输入邮箱(メールアドレス)
与密码(パスワード)后点击 "ログイン" 提交。登录逻辑封装在 [`utils/ngcomLogin.ts`](utils/ngcomLogin.ts:1)。

**登录态复用**:`playwright.config.ts` 中的 `ngcom-setup` 项目([`tests/ngcom.setup.ts`](tests/ngcom.setup.ts:1))
会在 NGCOM 用例执行前只登录一次,并把登录状态保存到 `playwright/.auth/ngcom.json`(已加入 `.gitignore`);
`chromium-ngcom` 项目通过 `storageState` 复用该登录态。若登录态失效或登录后被弹回拦截页,
`ngcomLoginAndNavigate()` 会自动重新走完整登录流程(可重试多次)。

**测试用例列表**(共 12 个,位于 [`tests/NGCOM-MyBookings.spec.ts`](tests/NGCOM-MyBookings.spec.ts:1)):

| # | 用例 | 状态说明 |
| --- | --- | --- |
| 1 | 登录后成功进入 My Bookings 页面 | 可正常运行 |
| 2 | 正确展示 "今後の予約" 区块及数量 | 可正常运行 |
| 3 | 正确展示 "過去の予約" 区块及数量 | 可正常运行 |
| 4 | "今後の予約" 卡片展示房间名/地点/日期 | 可正常运行 |
| 5 | "過去の予約" 卡片展示房间名/地点/日期 | 可正常运行 |
| 6 | 切换到 "部屋を予約" tab 后状态正确 | 可正常运行 |
| 7 | 切换到 "施設" tab 后状态正确 | 可正常运行 |
| 8 | 切换 tab 后再切回,数据保持一致 | 可正常运行 |
| 9 | 点击预订卡片进入 Booking Details 详情页 | ⚠️ 依据设计稿预先编写,若当前环境该功能未开发/未启用,自动 `test.skip()` |
| 10 | 详情页展示 Share Booking / Add to Calendar 入口 | ⚠️ 同上,依赖用例 9 的跳转成功 |
| 11 | 详情页打开取消预订确认弹窗及取消政策说明 | ⚠️ 同上,依赖用例 9 的跳转成功 |
| 12 | 确认取消预订后展示已取消状态 | ⚠️ 默认关闭(避免污染共享 QA 数据),需设置 `NGCOM_RUN_DESTRUCTIVE_TESTS=true` 才会执行 |

> 用例 9~11 是**提前**依据需求方提供的设计稿(Booking Details / Cancel Booking 流程截图)
> 编写完成的。经实测确认,当前 QA 环境点击预订卡片尚未触发详情页跳转或详情面板展开
> (该功能可能仍在开发中)。用例内置了跳转检测逻辑(见 `openBookingDetails()` 辅助函数):
> 一旦该功能上线生效,这些用例会自动从"跳过"变为真正执行并进行断言,**无需修改测试代码**。

**运行方式**:

```bash
npx playwright test tests/NGCOM-MyBookings.spec.ts
```

**环境变量**(见 `.env` / `.env.example`):

| 变量名 | 说明 |
| --- | --- |
| `NGCOM_BOOKING_URL` | Room Booking 页面地址 |
| `NGCOM_USERNAME` | 登录邮箱 |
| `NGCOM_PASSWORD` | 登录密码 |
| `NGCOM_RUN_DESTRUCTIVE_TESTS` | 是否运行真实取消预订的破坏性测试,默认 `false` |
