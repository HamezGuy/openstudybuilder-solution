// The ODM translated text types. `value` is what is stored; `key` names the catalog row
// (CRFTranslatedTexts.types.<key>) that words the type in the reader's language; `title` is the English fallback.
export default [
  {
    key: 'completion_instructions',
    title: 'Completion Instructions [osb:CompletionInstructions]',
    value: 'osb:CompletionInstructions',
  },
  { key: 'description', title: 'Description', value: 'Description' },
  {
    key: 'design_notes',
    title: 'Design Notes [osb:DesignNotes]',
    value: 'osb:DesignNotes',
  },
  {
    key: 'display_text',
    title: 'Display Text [osb:DisplayText]',
    value: 'osb:DisplayText',
  },
  { key: 'question', title: 'Question', value: 'Question' },
]
