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

test('move animation preserves duplicate tiles and honors reduced motion',async({page})=>{
 const initial={id:'demo',token:'demo',racks:[[0,0,1,2],[4,5,6]],table:[],opened:[true,false],turn:0,revision:0,pile_count:99,winners:[],action:'Game ready',sets:1};
 await page.route('**/api/games',route=>route.fulfill({json:initial}));
 await page.route('**/api/games/demo/step',route=>route.fulfill({json:{...initial,racks:[[0],[4,5,6]],table:[[0,1,2]],turn:1,revision:1,action:'Player 1: played 3 tiles'}}));
 await page.goto('http://localhost:3100');
 await page.getByRole('button',{name:'New game'}).click();
 await page.getByRole('button',{name:'Step',exact:true}).click();
 await expect(page.locator('[data-motion=out]')).toHaveCount(3);
 await expect(page.getByText('Player 1: played 3 tiles',{exact:true})).toBeVisible();
 await expect(page.getByLabel('New or rearranged meld')).toHaveCount(1);
 await expect(page.locator('.player-motion').first().locator('.game-tile')).toHaveCount(1);
 await page.emulateMedia({reducedMotion:'reduce'});
 expect(await page.getByLabel('New or rearranged meld').evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
});
