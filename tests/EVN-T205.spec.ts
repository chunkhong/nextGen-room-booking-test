import { test, expect, Page, Locator } from '@playwright/test';
import { loginAndNavigate } from '../utils/login';

/**
 * 测试用例: EVN-T205
 * 需求单号: ADM-FACILITYMGMT-610
 * 测试场景: Preserve Data On Server Error During Save
 *           (保存时服务器返回 500 错误,表单已填写的数据必须完整保留,不被清空)
 *
 * 说明: 该表单为自定义组件库实现。经实际页面快照(accessibility snapshot)确认:
 *   - 普通输入框的 accessible name 恰好等于标签文本
 *     (例如 textbox "Facility Name *"、textbox "Facility Description")
 *   - 自定义下拉框(Facility Status / State/Province/Region / Start Time /
 *     End Time / Day(s))由一个 button[name="Dropdown"] 包裹一个只读的展示用
 *     textbox(其 accessible name 即为字段标签),点击该 button 会展开一个
 *     listitem 列表供选择
 *   - Contact Phone Number 的号码输入框角色为 spinbutton,表单中唯一一个
 *
 * 重要发现1: Facility Name 字段在填写后,若后续继续填写其他字段(触发 blur/焦点切换),
 * 会被系统清空(推测系统在失焦时对该字段做名称唯一性校验的真实 API 调用,
 * 此时尚未设置 500 拦截,校验结果导致字段被重置)。因此:
 *   1. 提前在填表前注册 500 拦截,让该校验请求也返回 500,不再清空字段;
 *   2. 同时将 Facility Name 的填写调整为最后一步,紧邻点击 Save 之前,双重保障。
 *
 * 重要发现2: 表单还包含一个 "Operating Hours" 必填分区,主 Save 按钮默认 disabled,
 * 必须先点击 "+ Add Operation Hours" 展开侧边栏,填写 Start Time / End Time / Day(s)
 * 并点击侧边栏内的 Save 按钮完成一条营业时间记录后,主表单的 Save 按钮才会启用。
 * 侧边栏的 Save 按钮与主表单 Save 按钮的 accessible name 相同(均为 "Save"),
 * 通过 .last() 区分(侧边栏在 DOM 中渲染在后)。
 */

const FACILITY_BOOKING_URL =
  process.env.FACILITY_BOOKING_URL ||
  'https://admin-qa.jp-preprod.ngcom.amway.net/en-us/affiliate/booking?tab=facilities';

// 测试数据集中管理,便于维护与复用
const facilityData = {
  name: 'Auto Test Facility',
  description: 'Test description content',
  status: 'Active',
  // 默认国家区号已是 +81 (Japan),因此无需再单独选择区号
  phoneNumber: '0312345678',
  address1: '123 Test Street',
  city: 'Nagoya City',
  stateProvince: 'Nagoya',
  zipCode: '460-0008',
  // 表单必填项,原始需求未提及,但 Save 按钮默认 disabled,必须填写才能启用保存
  mapLink: 'https://www.amway.co.jp/test-facility',
};

test.describe('EVN-T205 - ADM-FACILITYMGMT-610', () => {
  test('Preserve Data On Server Error During Save', async ({ page }) => {
    // ============================================================
    // Step 1: 自动登录并导航至 Facility Booking 页面
    // ============================================================
    await test.step('登录系统并导航到 Facility Booking 页面', async () => {
      await loginAndNavigate(page, FACILITY_BOOKING_URL);
      await expect(page).toHaveURL(/booking\?tab=facilities/);
    });

    // ============================================================
    // Step 2: 点击 "Add New Facility" 按钮,打开新增表单
    // ============================================================
    await test.step('点击 Add New Facility 按钮打开表单', async () => {
      const addNewFacilityBtn = page.getByRole('button', { name: 'Add New Facility' });
      await addNewFacilityBtn.waitFor({ state: 'visible', timeout: 15000 });
      await addNewFacilityBtn.click();
    });

    // ============================================================
    // Step 3: 拦截保存/校验请求,模拟服务器返回 500 错误
    // 注: 提前在填表前注册拦截,避免字段失焦时触发的真实校验请求
    //     (例如 Facility Name 唯一性校验)干扰表单状态。
    // ============================================================
    await test.step('拦截保存接口并模拟 500 服务器错误', async () => {
      await page.route('**/api/**', (route) => {
        route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Internal Server Error' }),
        });
      });
    });

    // ============================================================
    // Step 4: 添加 Operating Hours(必填分区,不完成则主 Save 按钮保持 disabled)
    // ============================================================
    await test.step('添加 Operating Hours 记录', async () => {
      const addHoursBtn = page.getByRole('button', { name: '+ Add Operation Hours' });
      await addHoursBtn.waitFor({ state: 'visible', timeout: 15000 });
      await addHoursBtn.click();

      await selectFirstDropdownOption(page, 'Start Time');
      await selectFirstDropdownOption(page, 'End Time');
      // Day(s) 为多选复选框列表(checkbox),而非 listitem,需单独处理
      await selectFirstDropdownCheckbox(page, 'Day(s)');

      // 侧边栏内的 Save 按钮(与主表单 Save 同名,取最后一个 = 侧边栏内的)
      const panelSaveButton = page.getByRole('button', { name: 'Save' }).last();
      await expect(panelSaveButton).toBeEnabled({ timeout: 10000 });
      await panelSaveButton.click();
    });

    // ============================================================
    // Step 5: 填写表单各字段(Facility Name 放最后填写,紧邻 Save 之前,
    //         避免后续字段切换焦点导致其被重置)
    // ============================================================
    await test.step('填写 Facility 表单数据', async () => {
      await fillTextField(page, 'Facility Description', facilityData.description);
      await selectCustomDropdown(page, 'Facility Status', facilityData.status);

      // Contact Phone Number: 默认区号已是 +81 (Japan),表单中仅有一个 spinbutton,直接定位
      const phoneInput = page.getByRole('spinbutton').first();
      await phoneInput.waitFor({ state: 'visible', timeout: 15000 });
      await phoneInput.fill(facilityData.phoneNumber);

      await fillTextField(page, 'Address 1', facilityData.address1);
      await fillTextField(page, 'City', facilityData.city);
      await selectCustomDropdown(page, 'State/Province/Region', facilityData.stateProvince);
      await fillTextField(page, 'ZIP/Postal Code', facilityData.zipCode);
      // 必填字段,需填写以启用 Save 按钮
      await fillTextField(page, 'Facility Map Link', facilityData.mapLink);

      // Facility Name 最后填写,紧邻点击 Save,避免被后续字段交互清空
      await fillTextField(page, 'Facility Name', facilityData.name);
    });

    // ============================================================
    // Step 6: 点击 Save 按钮触发保存
    // ============================================================
    await test.step('点击 Save 按钮触发保存', async () => {
      const saveButton = page.getByRole('button', { name: 'Save' });
      // 表单必填项(含 Operating Hours)填写完成后,Save 按钮应从 disabled 变为可点击
      await expect(saveButton).toBeEnabled({ timeout: 15000 });
      await saveButton.click();
    });

    // ============================================================
    // Step 7: 断言 - 页面展示了 500 错误提示
    // ============================================================
    await test.step('断言页面展示 500 错误提示 (Toast/Error Notice)', async () => {
      const errorMessage = page.getByText(
        /internal server error|500|something went wrong|error occurred|failed to save|保存失败|服务器错误/i
      );
      await expect(errorMessage.first()).toBeVisible({ timeout: 15000 });
    });

    // ============================================================
    // Step 8: 断言 - 表单数据完整保留,未被清空
    // ============================================================
    await test.step('断言表单数据在报错后仍完整保留', async () => {
      await expect(textboxByName(page, 'Facility Name')).toHaveValue(facilityData.name);
      await expect(textboxByName(page, 'Facility Description')).toHaveValue(
        facilityData.description
      );
      await expect(textboxByName(page, 'Address 1')).toHaveValue(facilityData.address1);
      await expect(textboxByName(page, 'City')).toHaveValue(facilityData.city);
      await expect(textboxByName(page, 'ZIP/Postal Code')).toHaveValue(facilityData.zipCode);
    });
  });
});

// ==================================================================
// Helper Functions
// ==================================================================

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 通过 accessible name(子串、大小写不敏感匹配)定位普通输入框。
 * 该组件库的输入框 accessible name 恰好等于可见标签文本。
 */
function textboxByName(page: Page, labelText: string): Locator {
  return page.getByRole('textbox', { name: labelText }).first();
}

/** 填写普通文本输入框/文本域 */
async function fillTextField(page: Page, labelText: string, value: string): Promise<void> {
  const control = textboxByName(page, labelText);
  await control.waitFor({ state: 'visible', timeout: 15000 });
  await control.fill(value);
}

/**
 * 定位自定义下拉框的展开按钮:通过内部展示 textbox 的 accessible name 反查
 * 其外层 button[name="Dropdown"]。
 */
function dropdownButtonByLabel(page: Page, labelText: string): Locator {
  return page
    .getByRole('button', { name: 'Dropdown' })
    .filter({ has: page.getByRole('textbox', { name: labelText, exact: true }) })
    .first();
}

/**
 * 操作自定义下拉选择组件:点击展开按钮 -> 在选项列表中点击精确匹配的选项文本。
 * 使用锚定正则精确匹配选项文本,避免子串误匹配(例如 "Active" 误命中 "Inactive")。
 */
async function selectCustomDropdown(
  page: Page,
  labelText: string,
  optionText: string
): Promise<void> {
  const dropdownButton = dropdownButtonByLabel(page, labelText);
  await dropdownButton.waitFor({ state: 'visible', timeout: 15000 });
  await dropdownButton.click();

  const wrapper = dropdownButton.locator('xpath=..');
  const exactOptionPattern = new RegExp(`^${escapeRegExp(optionText)}$`, 'i');
  const option = wrapper.getByRole('listitem').filter({ hasText: exactOptionPattern }).first();
  await option.waitFor({ state: 'visible', timeout: 5000 });
  await option.click();
}

/**
 * 操作自定义下拉选择组件,但不关心具体选项文本,直接选择列表中的第一项。
 * 用于 Start Time / End Time 等无需断言具体取值的字段(选项以 listitem 渲染)。
 */
async function selectFirstDropdownOption(page: Page, labelText: string): Promise<void> {
  const dropdownButton = dropdownButtonByLabel(page, labelText);
  await dropdownButton.waitFor({ state: 'visible', timeout: 15000 });
  await dropdownButton.click();

  const wrapper = dropdownButton.locator('xpath=..');
  const firstOption = wrapper.getByRole('listitem').first();
  await firstOption.waitFor({ state: 'visible', timeout: 5000 });
  await firstOption.click();
}

/**
 * 操作多选复选框式下拉组件(例如 Day(s)),展开后选项以 checkbox 渲染而非
 * listitem。直接勾选展开列表中的第一个 checkbox(例如 Monday)。
 */
async function selectFirstDropdownCheckbox(page: Page, labelText: string): Promise<void> {
  const dropdownButton = dropdownButtonByLabel(page, labelText);
  await dropdownButton.waitFor({ state: 'visible', timeout: 15000 });
  await dropdownButton.click();

  const wrapper = dropdownButton.locator('xpath=..');
  const firstCheckbox = wrapper.getByRole('checkbox').first();
  await firstCheckbox.waitFor({ state: 'visible', timeout: 5000 });
  // 自定义样式复选框: 真实 <input type="checkbox"> 常被装饰性图标 span 遮挡,
  // 常规 click 的可点击性检测会失败,使用 force 绕过遮挡检测直接触发点击。
  await firstCheckbox.click({ force: true });

  // 勾选后收起下拉列表(再次点击 Dropdown 按钮),避免遮挡后续操作
  await dropdownButton.click();
}
