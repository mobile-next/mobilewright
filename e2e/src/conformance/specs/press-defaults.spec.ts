import type { Expect, Page } from '@playwright/test';
import { pageWithBody } from './fixtures.js';

export const pressDefaultsSpec = async (page: Page, expect: Expect): Promise<void> => {
  await page.goto(pageWithBody(`
    <form onsubmit="event.preventDefault();document.querySelector('#submitted').textContent=event.submitter?.id ?? 'form'">
      <input id="entry">
      <button id="submit" disabled>Submit</button>
    </form>
    <p id="submitted">none</p>
    <input id="canceled" value="abcd" onbeforeinput="event.preventDefault()">
    <input id="selected" value="abcd">
    <input id="number" type="number">
    <div id="rich" contenteditable><b>formatted</b></div>
  `));

  const entry = page.locator('#entry');
  const submitted = page.locator('#submitted');
  await entry.press('Enter');
  await expect(submitted).toHaveText('none');

  await page.evaluate("document.querySelector('#submit').disabled = false");
  await entry.press('Enter');
  await expect(submitted).toHaveText('submit');

  const canceled = page.locator('#canceled');
  await canceled.press('x');
  await expect(canceled).toHaveValue('abcd');

  const selected = page.locator('#selected');
  await selected.focus();
  await page.evaluate("document.querySelector('#selected').setSelectionRange(1, 3)");
  await selected.press('x');
  await expect(selected).toHaveValue('axd');

  const number = page.locator('#number');
  await number.press('2');
  await expect(number).toHaveValue('2');

  const rich = page.locator('#rich');
  await rich.focus();
  await page.evaluate(`(() => {
    const boldText = document.querySelector('#rich b').firstChild;
    document.getSelection().setBaseAndExtent(boldText, 0, boldText, 1);
  })()`);
  await rich.press('x');
  await expect(rich.locator('b')).toHaveText('xormatted');
  await rich.press('Backspace');
  await expect(rich.locator('b')).toHaveText('ormatted');
};
