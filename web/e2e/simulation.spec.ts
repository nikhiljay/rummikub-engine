import {test,expect} from '@playwright/test';
test('deal, step, play, pause and mobile layout',async({page},testInfo)=>{
 await page.goto('http://localhost:3100');
 await expect(page.getByRole('button',{name:'Step',exact:true})).toBeDisabled();
 for(const n of [2,4,8]){
  await page.getByLabel('Players',{exact:true}).selectOption(String(n));
  await page.getByRole('button',{name:'New game'}).click();
  await expect(page.getByText('14 tiles · Needs 30 to open',{exact:true})).toHaveCount(n);
  await page.getByRole('button',{name:'Step',exact:true}).click();
  await expect(page.getByText(/1 turns played/)).toBeVisible();
 }
 await page.getByRole('button',{name:'Play',exact:true}).click();
 await expect(page.getByText(/2 turns played/)).toBeVisible();
 await page.getByRole('button',{name:'Pause',exact:true}).click();
 await expect(page.getByRole('button',{name:'Step',exact:true})).toBeEnabled();
 const text=await page.locator('[role=status]').innerText();
 await page.waitForTimeout(900);
 await expect(page.locator('[role=status]')).toHaveText(text);
 await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const select=await page.getByLabel('Players',{exact:true}).boundingBox();
 expect(select?.width).toBeGreaterThan(100);
 await page.screenshot({path:testInfo.outputPath('mobile.png'),fullPage:true});
});
