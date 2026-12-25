// Tab title and canonical link of the page on screen.
export const setPageTitle = (title: string) => {
  document.title = title;
  document.head.querySelector('link[rel="canonical"]')?.setAttribute("href", location.href);
};
