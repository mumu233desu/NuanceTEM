import { test, expect } from '@playwright/test';

test.describe('NuanceTEM Visual & E2E Testing', () => {
  test('Dashboard and Navigation Layout Test', async ({ page }) => {
    await page.goto('/');

    // 验证 Dashboard 主标题与双进度条
    await expect(page.locator('h1')).toContainText('学习概览');
    await expect(page.getByText('今日新学')).toBeVisible();
    await expect(page.getByText('今日复习')).toBeVisible();

    // 导航到 Quiz 页面并验证新词学习与自由刷题模式切换
    await page.click('text=词汇挑战');
    await expect(page.locator('h2').first()).toContainText('每日新词学习');

    await page.click('text=自由刷题模式');
    await expect(page.locator('h2').first()).toContainText('自由刷题');

    // 导航到 Review 页面
    await page.click('text=智能复习');
    await expect(page.locator('h2').first()).toContainText('智能复习');
  });
});
