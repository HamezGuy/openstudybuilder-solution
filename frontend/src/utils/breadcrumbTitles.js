/**
 * The trail with its menu levels named as the menu names them now. A level's title is recorded as text when its
 * screen opens, so after a change of language (or a reload in another one) it would keep the words it was opened in.
 * A level that a tab or a record wrote is left as it is.
 */
export function menuBreadcrumbTitles(breadcrumbs, menuItems) {
  const items = menuItems?.[breadcrumbs[0]?.title]?.items ?? []
  const screen = (level) => {
    const to = breadcrumbs[level]?.to
    // A tab's level links to its menu screen too, with the tab in its parameters.
    return to?.name && !to.params?.tab ? to.name : undefined
  }
  const titles = {}
  const child = screen(2)
  const parent = child
    ? items.find((item) =>
        item.children?.some((sub) => sub.url?.name === child)
      )
    : undefined
  if (parent) {
    titles[1] = parent.title
    titles[2] = parent.children.find((sub) => sub.url?.name === child).title
  } else if (screen(1)) {
    titles[1] = items.find((item) => item.url?.name === screen(1))?.title
  }
  return breadcrumbs.map((crumb, level) =>
    titles[level] ? { ...crumb, title: titles[level] } : crumb
  )
}
