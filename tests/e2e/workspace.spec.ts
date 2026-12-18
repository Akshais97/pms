import { test, expect } from "@playwright/test";
import { signIn } from "./helpers";

test("workspace theme, pinned navigation, search and mobile chat",async({browser})=>{
  const {page,accountId}=await signIn(browser,"a-approver");
  try {
    const root = page.locator("html");
    const nav = page.getByRole("navigation",{name:"Main"});
    const menu = nav.locator(".panel");
    await expect(root).toHaveAttribute("data-theme","dark");
    await expect(page.locator("body")).toHaveCSS("background-color","rgb(16, 16, 16)");
    await expect(page.locator(".metrics .stat")).toHaveCount(6);
    const b = nav.getByRole("button",{name:"Approvals"});
    await b.hover();
    await expect(menu).toBeVisible();
    await b.click();
    await page.mouse.move(20,500);
    await page.waitForTimeout(250);
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await nav.getByRole("button",{name:/Account:/}).click();
    await nav.getByText("Light / dark theme").click();
    await expect(root).toHaveAttribute("data-theme","light");
    await expect(menu).toBeHidden();
    expect((await page.context().cookies()).some(c=>c.name==="pp_theme")).toBe(false);
    await nav.getByRole("button",{name:"Assistant and search"}).click();
    await nav.getByRole("searchbox").fill("timeline");
    await nav.getByRole("link",{name:"Timeline & Blockers"}).click();
    await expect(page).toHaveURL(/timeline$/);
    await expect(page.getByRole("button",{name:"Preview",exact:true})).toBeEnabled();
    await page.locator("main select").first().selectOption({index:1});
    await page.getByRole("button",{name:"Preview",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Would move"})).toBeVisible();
    await page.setViewportSize({width:390,height:844});
    await page.goto("/w/"+accountId+"/inbox?tab=chats");
    await page.locator(".inbox-conversations .list button").first().click();
    await expect(page.getByRole("textbox",{name:"Message",exact:true})).toBeVisible();
    await page.locator(".back-to-chats").click();
    await expect(page.getByPlaceholder("Search conversations")).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(390);
  }finally{await page.context().close();}
});
