import { expect, test } from '@playwright/test'

test('the five-step first visit can be completed, replayed and dismissed without changing the draft', async ({ page }) => {
  await page.goto('/')
  const tour = page.getByRole('dialog', { name: 'Plugin Studio tour' })
  const next = tour.getByRole('button', { name: 'Next' })
  await expect(tour).toContainText('only in this browser')
  await expect(tour).toContainText('never sends your files')
  await expect(next).toBeFocused()
  await next.click()
  await expect(tour).toContainText('Create or import a plugin')
  await tour.getByRole('button', { name: 'Previous' }).click()
  await expect(tour).toContainText('Step 1 of 5')
  await page.keyboard.press('ArrowRight')
  await expect(tour).toContainText('Step 2 of 5')
  await next.click()
  await expect(tour).toContainText('Plugin settings')
  await next.click()
  await expect(tour).toContainText('Add skills and connectors')
  await next.click()
  await expect(tour).toContainText('Step 5 of 5')
  await tour.getByRole('button', { name: 'Finish' }).click()
  await page.reload()
  const privacy = page.getByRole('button', { name: /Saved in this browser.*No uploads/ })
  await expect(privacy).toBeVisible()
  await expect(tour).toBeHidden()
  await page.getByLabel('Skill name', { exact: true }).fill('my-private-draft')
  await privacy.click()
  await expect(page.getByRole('dialog')).toContainText('never sends your files, edits or settings to a server')
  await page.getByRole('button', { name: 'Take the tour' }).click()
  await expect(tour).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tour).toBeHidden()
  await expect(page.getByLabel('Skill name', { exact: true })).toHaveValue('my-private-draft')
})

test('the spotlight follows mobile controls, opens the explorer and remembers Skip', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 })
  await page.goto('/')
  const tour = page.getByRole('dialog', { name: 'Plugin Studio tour' })
  await tour.getByRole('button', { name: 'Skip tour' }).click()
  await page.reload()
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('button', { name: 'Take the tour' }).click()
  for (const target of ['privacy', 'create', 'settings', 'skills', 'download']) {
    if (target === 'skills') await page.setViewportSize({ width: 667, height: 375 })
    await expect.poll(() => page.evaluate(id => {
      const anchor = document.querySelector(`[data-tour="${id}"]`)?.getBoundingClientRect()
      const ring = document.querySelector('.tour-spotlight')?.getBoundingClientRect()
      const card = document.querySelector('.tour-card')?.getBoundingClientRect()
      if (!anchor || !ring || !card || !anchor.width) return false
      return Math.abs(anchor.left + anchor.width / 2 - ring.left - ring.width / 2) < 1 &&
        Math.abs(anchor.top + anchor.height / 2 - ring.top - ring.height / 2) < 1 &&
        card.left >= 0 && card.top >= 0 && card.bottom <= innerHeight && card.right <= innerWidth &&
        (card.left > ring.right || card.top > ring.bottom || card.bottom < ring.top)
    }, target)).toBe(true)
    await tour.getByRole('button', { name: target === 'download' ? 'Finish' : 'Next' }).click()
  }
  await expect(page.getByRole('complementary')).toBeHidden()
  await expect(page.getByText('Saved in this browser')).toBeVisible()
})
