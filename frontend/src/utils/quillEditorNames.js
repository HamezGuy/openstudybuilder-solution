// PLAN-42: Quill names its editable area's placeholder and its toolbar buttons once, in English, when an editor is
// made. These helpers name the editable area (a multi-line text box named by its label, which is also its
// placeholder) and the toolbar buttons in the reader's language, and name them again after a language change.

// The toolbar buttons as Quill names them (format, or format:value) and the catalog row that names each one. The
// English rows read as Quill's own names ('bold', 'script: sub' and so on), so English stays as before.
const TOOLBAR_KEYS = {
  bold: 'NNTemplateInputField.toolbar_bold',
  italic: 'NNTemplateInputField.toolbar_italic',
  underline: 'NNTemplateInputField.toolbar_underline',
  'script:sub': 'NNTemplateInputField.toolbar_subscript',
  'script:super': 'NNTemplateInputField.toolbar_superscript',
  'list:ordered': 'NNTemplateInputField.toolbar_ordered_list',
  'list:bullet': 'NNTemplateInputField.toolbar_bullet_list',
}

// The names of one editor, worded with the caller's translate function when drawn.
export function quillEditorNames(translate, label) {
  const toolbar = {}
  for (const [button, key] of Object.entries(TOOLBAR_KEYS)) {
    toolbar[button] = translate(key)
  }
  return { label, toolbar }
}

// Sets the names on a ready Quill editor; nothing typed, no selection and no focus changes.
export function nameQuillEditor(quill, { label, toolbar }) {
  if (!quill?.root) {
    return
  }
  quill.root.setAttribute('role', 'textbox')
  quill.root.setAttribute('aria-multiline', 'true')
  if (label) {
    quill.root.setAttribute('aria-label', label)
    quill.root.setAttribute('data-placeholder', label)
  }
  const container = quill.getModule('toolbar')?.container
  for (const button of container?.querySelectorAll('button') ?? []) {
    const format = [...button.classList]
      .find((name) => name.startsWith('ql-'))
      ?.slice(3)
    const name = toolbar[button.value ? `${format}:${button.value}` : format]
    if (name) {
      button.setAttribute('aria-label', name)
    }
  }
}
