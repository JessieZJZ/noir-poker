// The game uses its own native scroll view. Other pages still scroll the viewport.
export async function scrollPage(mini, top) {
  const page = await mini.currentPage();
  if (page.path === 'pages/table/table') {
    await (await page.$('#table-scroll')).scrollTo(0, top);
  } else {
    await mini.pageScrollTo(top);
  }
}

export async function tableScrollOffset(page) {
  const [start, view] = await Promise.all(
    ['#table-start-a', '#table-scroll'].map(async (selector) => (await page.$(selector)).offset()),
  );
  return view.top - start.top;
}
