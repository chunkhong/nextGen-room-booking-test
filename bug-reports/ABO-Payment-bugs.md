# ABO Payment Module (NGCOM-EVN-PAYMENT) - Bug 报告

## 汇总

| # | 标题 | 对应用例 | 严重程度(建议) | 状态 |
|---|---|---|---|---|
| PAY-BUG-1 | 付款失败 / 离开网关后点击「支払いを再試行」→「確認して支払う」,跳转到商品购物车结账页 `/checkout`(「お届け先・お支払方法の設定」) | TC9 / TC10 / TC27 / TC28 / TC29 / TC30 / TC31 | **高** | 未修复(疑似与 EVN-569 相关) |
| PAY-BUG-2 | 付款网关不可用时,结账页 60 秒内没有任何错误提示 | TC5 | 中 | 未修复 |
| PAY-BUG-3 | ~~服务器端已禁用的付款方式被客户端提交时没有被拒绝~~ | TC7 | - | **已撤回**(测试方法不成立: 自動引き落とし 不是后端停用,而是账号资格限制) |
| PAY-BUG-7 | ~~(Mock)确認して支払う 被后端拒绝(place-order 4xx)后,前端没有任何错误提示~~ | TC7 | - | **已移除**(2026-12-08: TC7 不在手工测试表中,用例已删除) |
| PAY-BUG-4 | 已过期的有效期(01/20)没有被付款表单拦截,可以进入确认页 | TC13 | 中 | 未修复(付款页属于 Veritrans,可能由 Payment Team 负责) |
| PAY-BUG-5 | ~~卡号与 CVV 输入框接受特殊符号 `!@#`~~ | TC23 | - | **已撤回**(TC23 改为检查提交时是否拦截:三个字段都被拦截。有效期 / CVV 只有标红、无文字提示,可作为体验改进) |
| PAY-BUG-6 | 刚付款成功后一段时间内预订不可取消(`cancellable:false`),之后变为可取消 | 清理步骤(TC11)、TC26 前置条件 | 低 | 待确认是否为设计行为 |
| 数据 | Medium Risk 卡 2(2222…2224)在 QA 上付款**成功**,未被拒绝 | TC27(第一次执行) | - | 需 Payment Team 确认测试卡说明 |

- 环境: QA - ABO Portal `https://ngcom.qa.amway.co.jp/business/events/booking`
- 发现日期: 2026-11-03
- 测试房间: Jaya Meeting Room (Pinnacle)(`019ff98a-0dc1-74cc-bfcd-069e746d1f10`)
- 发现方式: Playwright 自动化 `tests/NGCOM-EVN-PAYMENT.spec.ts`
- 测试卡: Low Risk = 账户已保存卡 VISA `**11`;Medium Risk 1 / 2 = 「Use Another Card」输入(卡号只保存在 `.env`)

---

## PAY-BUG-1: 付款失败后重新付款,跳转到商品购物车结账页 `/checkout`

**标题(英文)**: After a failed booking payment, 「支払いを再試行」 → 「確認して支払う」 navigates to the product cart checkout (/checkout) instead of opening the payment popup

### 复现步骤
1. 预订房间 → チェックアウト → お支払方法: 一般カード / 新しいクレジットカード → 設定する → 利用規約に同意します → **確認して支払う**
2. Veritrans 弹窗: Use Another Card → 输入 Medium Risk 卡 1 → PROCEED TO CONFIRM → CONFIRM PAYMENT → 3-D Secure 页面 OK
3. 结账页显示对话框「カード認証に失敗しました」→ 点击 **支払いを再試行**(对话框关闭,停留在结账页)
4. (TC10)改选 登録済みのカード → 設定する,或(TC15)保持原方式;勾选利用規約 → 点击 **確認して支払う**

### 期望结果
- 打开 Veritrans 付款弹窗,可以对**同一个预订订单**重新付款

### 实际结果
- 没有打开付款弹窗,页面跳转到 `https://ngcom.qa.amway.co.jp/checkout`
- 页面标题「お届け先・お支払方法の設定」,是**商品购物车**的结账流程(代引き 手数料 330 円、製品の小計 25,500 円、合計 22,000 円、クラブAポイント)
- 与预订订单(注文ID 990031437 / 990031439 / 990031432,¥1,100)无关
- 自动化在该页面**没有提交任何内容**

### 影响
- ABO 付款失败后无法重新付款。自动化中所有"失败后重新付款"的用例都被此问题阻断:
  TC10(V1793696605300)、TC27(V1793778558792)、TC28、TC29、TC30(V1793699628569)、TC31(V1793699741556)
  (TC15 早期执行 V1793696157706 也遇到此问题;TC15 的最终结果为 Blocked(QA 无法验证 CVV),不再列入)
- TC27: 无法进入重新付款页面,因此看不到原始失败原因;付款记录的 `latestTxnFailureReason` 也为空
- 「支払いを再試行」后使用**相同**付款方式(TC28 / TC31)或**不同**付款方式(TC10 / TC29)结果相同
- 进入 Veritrans 后关闭弹窗返回(未输入卡、未付款),结账页同样显示「カード認証に失敗しました」,之后同样跳转到 `/checkout`(TC9: V1793697603801 / 990031448、V1793696779908 / 990031441)
- ABO 可能误在商品购物车下单

### 证据
- `test-results/NGCOM-EVN-PAYMENT-ABO-Paym-6665c-thod-After-A-Failed-Payment-chromium-ngcom/test-failed-1.png`(TC10 截图,`/checkout`)
- 报告附件 `placeOrder: Veritrans popup not shown`: `{ "url": "https://ngcom.qa.amway.co.jp/checkout" }`
- 相关预订: V1793696414796 / 990031437、V1793696605300 / 990031439(TC10),V1793696157706 / 990031432(TC15)

---

## PAY-BUG-2: 付款网关不可用时没有错误提示(TC5)

### 复现步骤
1. 结账页设定 新しいクレジットカード → 確認して支払う,同时所有发往 `*.veritrans.co.jp` 的请求失败(自动化用 `page.route` 中断,模拟网关故障)

### 期望结果
- 显示清晰的错误提示;不扣款;可以改用其他付款方式

### 实际结果
- 60 秒内页面上**没有任何错误提示**(弹窗不出现,也没有提示)
- 重新打开结账页后才显示「カード認証に失敗しました」(文案说"卡认证失败",与网关故障不符)
- 没有扣款(payStatus `unpaid`,成功交易 0);可以改用 登録済みのカード ✅

### 证据
- TC5 预订 V1793695147347 / 990031422

---

## ~~PAY-BUG-3: 服务器端已禁用的付款方式提交时没有被拒绝(TC7)~~ — 已撤回

撤回原因: 原测试方法不能证明这个结论。
- 「自動引き落とし」(JP_AJ_GUARANTEE)显示为不可用,原因是 `ERR_ACTIVE_ORDER`(前回のご注文の引き落とし確認中のため選択できません),
  这是**账号资格限制**,不是付款方式在后端被停用
- 自动化用 `page.route` 改写接口返回值来"模拟客户端缓存",这不是真实的缓存场景
- 当时观察到的 `POST /checkouts/{id}/payments`、`/place-order` 返回 200,但**没有生成任何 JP_AJ_GUARANTEE 交易**,也就是付款并没有成功,无法判定服务器是否放行
- TC7 改为 **Blocked(Unable to test)**: 需要 QA 能在后端真正停用一种付款方式的配置(Payment Team)

### 当时的记录(仅供参考)
- 预订 V1793695258154 / 990031423

---

## PAY-BUG-7(Mock): 付款提交被后端拒绝后,前端没有任何错误提示(TC7)

> 这是 **Playwright Mock** 的结果:验证的是前端处理后端拒绝的能力,**不代表**已验证真实 QA 后端的停用规则。
> 拒绝响应中的业务错误代码是**占位值**(项目资料中没有「付款方式已停用」的真实错误代码),真实错误代码下前端行为可能不同。

### 复现步骤(Mock)
1. 拦截 `POST /api/compaymentas/v1/applicable-payment-method-providers`,把 `JP_AJ_GUARANTEE`(自動引き落とし)改为 `invalid: false`
2. 选择 自動引き落とし → 設定する(真实请求,200)→ 利用規約 → 確認して支払う
3. 拦截 `POST /api/combookingas/v1/checkouts/{id}/place-order`,返回 HTTP 409:
   `{ "code": "automation-mock-payment-method-disabled", "title": "Conflict", "type": "about:blank", "detail": "...", "subDetails": [...] }`
   (结构与 combookingas 在 EVN-141 返回过的真实 409 相同)

### 期望结果
- 显示错误提示,告诉 ABO 该付款方式不能使用

### 实际结果(两次执行一致)
- 页面上没有 dialog、alert 或任何错误文字
- 「確認して支払う」变为禁用,用户不知道发生了什么
- 浏览器 console 记录 `API Request error occurred NextgenApiError: Something...`
- 付款被阻止 ✅:未跳转成功页,未打开付款弹窗,payStatus `unpaid`,成功交易 0,没有请求发往 Veritrans

### 证据
- 预订 V1793867807227 / 990031796、V1793868200557 / 990031797(TC1/2/4/6 共用的待付款结账页)
- trace: `test-results/NGCOM-EVN-PAYMENT-ABO-Paym-4afd4-d-With-A-Stale-Client-Cache-chromium-ngcom/trace.zip`

---

## PAY-BUG-4: 过期有效期没有被拦截(TC13)

- 输入 Medium Risk 卡 1 + 有效期 `0120`,点击 PROCEED TO CONFIRM 后进入确认页(Expiry date 01/20),表单没有提示过期
- 付款最终失败(未扣款),但无法区分是因为过期还是 Medium Risk 卡本身被拒(EVN-569)
- TC13 预订 V1793695364007 / 990031424

## ~~PAY-BUG-5: 卡号 / CVV 接受特殊符号(TC23)~~ — 已撤回

- 测试目标调整为「带字母 / 特殊符号提交时能否拦截付款」(不再检查输入框是否实时过滤字符)
- 2026-11-04 重跑(V1793777163245 / 990031620):
  - 卡号 `55554444ab!@#55554442` → 提交被拦截,显示「Invalid card number」
  - 有效期 `12a!`(框内 `12`)→ 提交被拦截,字段标红,无文字提示
  - CVV `1a!@`(框内 `1!@`)→ 提交被拦截,字段标红,无文字提示
  - 未进入确认页,payStatus `unpaid`,成功交易 0
- 改进建议(非 Bug): 有效期 / CVV 错误时只有标红,建议显示文字提示

## PAY-BUG-6: 刚付款成功后预订暂时不可取消

- TC11 付款成功(V1793696896039)后立即调用 `GET /bookings/{id}/cancellation` → `{"cancellable":false,"dayLeft":110}`
- 几分钟后再次调用 → `cancellable: true`,取消成功(全额退款 ¥1,100)
- 自动化清理已改为最多等待 5 分钟

## 数据问题: Medium Risk 卡 2 在 QA 付款成功

- TC27 第一次执行时,使用 Medium Risk 卡 2(`2222…2224`)付款**成功**(V1793695568990 / 990031429,payment `AUTHORIZED`)
- 已由维护脚本取消,全额退款 ¥1,100
- 之后所有"付款失败"场景改用 Medium Risk 卡 1。请 Payment Team 确认 Medium Risk 卡 2 的预期行为

## 已确认的正常行为(供参考)

- **重复点击(TC20)**: 「確認して支払う」与「CONFIRM PAYMENT」各连续点击 3 次,网关只收到 1 次付款请求,只有 1 笔成功交易,正常显示感谢页
- **两个会话(TC21)**: 同一订单在两个会话中同时付款,第二个会话显示「支払い処理を実行中です - 別のウィンドウですでに支払い処理を実行中です。このウィンドウは閉じてください。」,只有 1 笔成功交易
- **未完成 3-D Secure(TC18)**: 不完成验证即离开,交易正常失败(`ABORTED`),无扣款
- **发卡行拒绝(TC17)**: 显示通用提示「カード認証に失敗しました」,不泄露卡号 / CVV / 网关错误码
- **登録済みのカード**: 「確認して支払う」后可能直接扣款,不弹出 Veritrans CVV 输入窗口(与 新しいクレジットカード 不同)。请确认是否符合设计

