# EVN-337 Desktop - [ABO] Checkout Page - Bug 报告

## 汇总

| # | 标题 | 对应用例 | 严重程度(建议) | 状态 |
|---|---|---|---|---|
| BUG-1 | 结账页点击返回箭头后直接离开,没有离开确认框 | TC3 | 低 | 未修复 |
| BUG-2 | 进入结账页后房间锁定约 5 分钟即被释放(需求为 30 分钟) | TC2 / TC3 | **高** | 未修复 |
| BUG-3 | ~~「利用規約に同意します」默认未勾选,与设计不一致~~ | TC4 | - | **已撤回**(默认不勾选是正确的) |
| BUG-4 | 点击「利用規約。」无法打开条款,只会切换同意勾选框 | TC4 | 中 | 未修复 |
| BUG-5 | 感谢页没有「View Booking」按钮 | TC7 | 中 | 未修复 |
| BUG-6 | 支付成功后未收到预订确认邮件(疑似测试账号邮箱为 `...@example.com`) | TC8 | 中 | 未修复 |

- 环境: QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking`
- API: `https://ngcom.qa.amway.co.jp/api/combookingas/v1`
- 发现日期: 2026-10-20
- 测试房间: Jaya Meeting Room (Pinnacle) / Pinnacle Petaling Jaya(`019ff98a-0dc1-74cc-bfcd-069e746d1f10`)
- 发现方式: Playwright 自动化 `tests/NGCOM-EVN-337.spec.ts`,以及第 2 步结账页探测

---

## BUG-1: 结账页点击返回箭头后直接离开,没有离开确认框

**标题(英文)**: Back arrow on the Checkout page leaves immediately without a leave confirmation

### 复现步骤
1. 房间详情页 → **部屋を予約** → 选择时段 → 填写 Step 2 → **チェックアウト**
2. 在结账页点击页头左上角的返回箭头(`back-button-test-id`)

### 期望结果
- 弹出离开确认框,ABO 确认离开后才离开结账页(需求 TC3: "clicks the Back Arrow on the Checkout page and **confirms leaving**")

### 实际结果
- 立即跳转到 `/business/events/booking`,没有任何确认框
- 浏览器后退同样直接离开,也没有确认框

### 证据
- 自动化断言(TC3):
  ```
  Error: A leave confirmation should appear after the back arrow (QA leaves at once)
  Expected: true
  Received: false
  ```
- 截图 / 视频: `test-results/NGCOM-EVN-337-EVN-337-ABO--a4ee6-k-arrow-keeps-the-room-held-chromium-ngcom/`

---

## BUG-2: 进入结账页后房间锁定约 5 分钟即被释放(需求为 30 分钟)

**标题(英文)**: The room hold is released about 5 minutes after reaching the Checkout page (requirement: 30 minutes)

### 复现步骤
1. 房间详情页 → **部屋を予約** → 选择 2026-12-19 14:00–15:00 → 填写 Step 2 → **チェックアウト**
2. 进入结账页后,用 `GET /resources/{id}/slots?date=2026-12-19` 查看这两个时段的状态
3. 不付款,约 5 分钟后再次查看

### 期望结果
- 进入结账页后,该时段被锁定 30 分钟(需求 TC2);离开结账页后仍锁定 30 分钟(需求 TC3)

### 实际结果
| 时间(日本时间) | 操作 | 14:00 / 14:30 时段状态 |
|---|---|---|
| 22:05:38 | 进入结账页(`POST /bookings` 201,预订 `pending`) | `booked / bookable:false` |
| 约 22:06 | 仍在结账页 | `booked / bookable:false` |
| 约 22:09–22:10 | 离开结账页(浏览器后退、返回箭头) | — |
| **22:10:52** | 再次查询 | **`free / bookable:true`** |

- 预订本身仍为 `bookStatus: "pending"`,但时段已经可以被其他人预订
- 探测时所有非 GET 请求都被脚本拦截,释放**不是**由测试浏览器发出的写操作触发的

### 补充
- 尚不确定原因是锁定时长本身短于 30 分钟,还是离开结账页即释放。
- 自动化 TC2 / TC3 中,进入和离开结账页**之后立即**检查,时段均为 `booked`(断言通过)。所以问题出在锁定的**持续时间**上。
- 自动化脚本按约定(方案 B)**未挂机等待 30 分钟**。TC2 / TC3 的最终结果依据上述探测结果判定为 **Fail**。
- 接口没有返回锁定到期时间字段(`GET /bookings/{id}`、`/booking-sessions` 都没有),所以脚本无法断言"30 分钟"。
- 涉及预订: 予約ID V1792501538976 / 注文ID 990027185(第 2 步探测)

---

## BUG-3(已撤回,2026-10-20)

原标题: 「利用規約に同意します」默认未勾选,与设计不一致

### 撤回原因
- 已确认:「利用規約に同意します」**默认不勾选是正确的**行为,设计截图中的已勾选状态不作为预期。
- 编号保留,不再使用,以免和已经引用 BUG-4 ~ BUG-6 的地方混淆。

### 自动化处理
- TC4 改为断言默认**未勾选**,并且「確認して支払う」在同意之前为禁用状态(普通断言,不再用 `expect.soft`)。
- TC4 仍然是 Fail,原因是 BUG-4。

---

## BUG-4: 点击「利用規約。」无法打开条款,只会切换同意勾选框

**标题(英文)**: Clicking "利用規約。" does not open the terms and conditions; it only toggles the agree checkbox

### 复现步骤
1. 从弹窗进入结账页,勾选「利用規約に同意します」
2. 点击文字「利用規約。」(`checkout-terms-link`)

### 期望结果
- 打开条款内容(新标签页、同一页面或弹窗),ABO 阅读后返回,结账信息不丢失(需求 TC4)

### 实际结果
- 不打开任何条款:没有新标签页,没有弹窗,URL 不变
- 「利用規約。」是勾选框 `<label>` 里的一个 `<span>`(有手形光标,但没有 `href`),点击它只会切换勾选框
- 结果是:已勾选的同意被**取消**(true → false)。支付方式(新卡)和营销邮件勾选保持不变

### 证据
- 页面结构(探测):
  ```html
  <label for="checkbox-checkout-terms-..."><span class="label_oLALe">
    <span class="booking-checkout-page__terms-link_ZGJx8" data-testid="checkout-terms-link">利用規約。</span>に同意します
  </span></label>
  ```
- 自动化断言(TC4):
  ```
  Error: Clicking 利用規約 should open the terms (QA: it only toggles the checkbox)
  Expected: true
  Received: false

  Error: expect(received).toEqual(expected)
  - "terms": true,
  + "terms": false,
  ```
- 截图 / 视频: `test-results/NGCOM-EVN-337-EVN-337-ABO--9fa99-e-checkout-entries-are-kept-chromium-ngcom/`

### 修复建议
- 把「利用規約。」改为真正的链接(放在 label 外,或阻止事件冒泡到勾选框),在新标签页或弹窗中打开条款

---

## BUG-5: 感谢页没有「View Booking」按钮

**标题(英文)**: The Thank You page has no "View Booking" button

### 复现步骤
1. 完成结账并支付成功(Veritrans 测试卡)
2. 自动跳转到感谢页 `/business/events/booking/checkout/{orderId}/success`

### 期望结果
- 感谢页有「View Booking」按钮,点击后进入该预订的详情页(需求 TC7)

### 实际结果
- 感谢页 `<main>` 里只有:标题「ありがとうございます！」、确认邮件提示、予約概要、注文概要,**没有任何按钮或链接**

### 证据
- 感谢页结构(自动化快照,节选):
  ```yaml
  - main:
    - heading "ありがとうございます！" [level=1]
    - paragraph: ご予約の確認メールをお客様のメールアドレスに送信しました。
    - heading "予約概要" [level=2]
    - text: "予約ID: V1792507004946"
    - heading "Jaya Meeting Room (Pinnacle)" [level=3]
    - heading "注文概要" [level=2]
    - text: "注文ID: 990027195"
    - text: ... 合計 ￥2,500
    - img "Plaza"            # 以下为页面公共的 helpdesk / footer
  ```
- 自动化断言(TC7):
  ```
  Error: Thank You page should have a View Booking button
  Expected: visible
  Error: element(s) not found
  ```
- 截图: `test-results/NGCOM-EVN-337-EVN-337-ABO--02762-g-opens-the-booking-details-chromium-ngcom/test-failed-1.png`
- 涉及预订: 予約ID V1792507004946 / 注文ID 990027195(已付款)

---

## BUG-6: 支付成功后未收到预订确认邮件

**标题(英文)**: No booking confirmation e-mail is received after a successful payment

### 复现步骤
1. 完成结账并支付成功(予約ID V1792507004946 / 注文ID 990027195,2026-10-20 22:36 左右)
2. 感谢页显示「ご予約の確認メールをお客様のメールアドレスに送信しました。」
3. 查看测试账号的邮箱

### 期望结果
- 收到预订确认邮件(需求 TC8)

### 实际结果
- 未收到预订确认邮件(人工确认)

### 线索
- 结账页加载时发出的 `POST /compaymentas/v1/applicable-payment-method-providers` 请求体中,测试账号的邮箱是 **`...@example.com`** 形式的地址(本报告中省略完整地址)。
- `example.com` 是保留域名,邮件无法投递。如果预订确认邮件也发到这个地址,就不可能收到。
- 建议:确认确认邮件的收件地址来源;在 QA 上给测试账号配置可接收的邮箱后重新验证。如果换成真实邮箱后能收到,就是测试数据问题,不是产品 Bug。

### 自动化处理
- 脚本无法读取邮箱,TC8 在脚本中 `test.skip`,并加注释 "Final result: Fail (manual)"。最终结果按人工确认记为 **Fail**。

---

## 不属于 Bug 的说明

| 项目 | 说明 |
|---|---|
| TC1 免费设备 | QA 上所有在用房间都没有价格为 0 的设备(2026-10-20 检查了 15 个设施)。TC1 只核对了付费设备,免费部分 **Blocked**(缺测试数据) |
| TC9 支付失败 | 无法模拟:支付在第三方 Veritrans iframe 中完成;在我们的 `payment-details` 接口上模拟失败时,真实扣款已经发生;也没有会被拒绝的测试卡。结果记为 **Skip** |
