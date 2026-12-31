# Components and UI

## Component Structure

```
src/
├── api/             # Axios repository + one module per resource (see architecture-core.md)
├── components/      # Shared/reusable components
│   ├── library/     # Library-specific components
│   ├── studies/     # Study-specific components
│   ├── tools/       # Cross-cutting widgets: dialogs, charts, form fields,
│   │                #   table helpers, comment threads. FLAT — no subdirs.
│   ├── layout/      # AppBar, Drawer, PassThrough
│   ├── ui/          # Low-level field wrappers + notification/
│   └── preferences/ # PreferenceField.vue
├── views/           # Page-level components (routed)
│   ├── library/
│   ├── studies/
│   ├── administration/
│   ├── user/        # UserPreferences.vue
│   └── *.vue        # HomePage, LoginPage, LogoutPage, AuthCallback
├── stores/          # Pinia stores
├── composables/     # Vue 3 composition API reusable logic (see below)
├── plugins/         # Vue plugins (auth, i18n, vuetify, formRules, notificationHub, eventBus)
├── locales/         # i18n — a directory per language (see below)
├── styles/          # SCSS, incl. settings.scss consumed by the vuetify() plugin
├── utils/           # Utility functions
├── constants/       # Static constants and enums
├── assets/          # Static assets
├── demo/            # Demo mode: mock backend, auth stub, fixtures (see architecture-core.md)
└── extensions/      # Extensibility system (custom modules)
```

`library/` and `studies/` are by far the largest subtrees; the rest are small.

**Search `components/tools/` before building a new shared widget.** It is a large flat directory —
`ConfirmDialog`, `ActionsMenu`, `DataTableExportButton`, `DurationField`, chart wrappers, comment
threads — and the most common source of accidental duplication, because it is not named for
anything and does not appear in most mental models of the tree.

## Composables

Everything in `src/composables/`. All are plain `useX()` factories returning an object — none are
singletons, so each call site gets its own state. Check this list before writing a new one.

| Composable | Returns | Notes |
|-----------|---------|-------|
| `useAccessGuard()` | `{ userInfo, checkPermission }` | `checkPermission(role)` returns **`true` unconditionally** unless both `OAUTH_ENABLED` and `OAUTH_RBAC_ENABLED` are set — so permission checks are inert in a default local setup. Fails closed on a null `userInfo`. |
| `useErrorHandler(error)` | — (side effect) | Takes an Axios error, resolves a message from `api.errors.*` / `api.fields.*`, and raises a sticky error toast. **Already called by the repository interceptor** — see the double-toast warning in `patterns.md`. |
| `useInfiniteScroll(fetchFn, opts)` | `{ items, loading, currentPage, hasMore, searchQuery, loadMore, reset, search }` | `fetchFn(page, searchQuery)`; `opts.pageSize` default 50, `opts.initialPage` default 1. |
| `useTableSchema(fetchSchema)` | `{ schema }` | Loads once what the API says about a listing's fields (`GET .../table-schema`: searchable, filterable, search types). `schema` is null until loaded and stays null on failure. Pure helpers on the schema are in `@/utils/tableSchema`. `NNTable` takes it as `table-schema`. |
| `useTabKeys()` | `{ tabKeys, updateTabKey }` | Increments a per-tab counter used as a `:key` to force remount of a tab's contents. |
| `useShake(duration = 1000)` | `{ isShaking, activateShake }` | Sets a flag for ~1s to drive a shake animation. `activateShake(false)` is a no-op. |
| `useNumericValues()` | `{ createNumericValue, createNumericValues, createNumericValuePayload, hasNumericValue }` | `createNumericValuePayload(item)` validates finite numbers / decimal numeric strings (including scientific notation), rejects blanks and other types, and returns a new payload with a JSON numeric `value`, preserving other fields (including `sdtm_domain_uid`) without mutating the input or posting. `createNumericValue` uses this payload to POST numeric-value-with-unit concepts and returns a uid. `hasNumericValue(value)` checks presence only: absent / blank values are false, zero and malformed non-empty inputs are present (validation belongs to the payload helper). `createNumericValues` preserves zero, skips optional entries with absent / blank values or missing units, and validates all non-empty values before posting (even when a unit is missing). Local validation failures raise a localized sticky `notificationHub` error and throw; API failures are notified by the repository. Keep creation inside the forms' `try/finally` so working state resets on failures. |
| `useActivities()` | `{ displayActivityGroups, displayActivitySubgroups }` | Builds bullet-joined **HTML strings** from `activity_groupings`, escaped via `@/utils/sanitize`. Intended for `v-html`; keep the escaping if you touch it. |
| `usePharmaceuticalProducts()` | `{ getIngredientName, displayIngredients, displayDosageForms, displayRoutesOfAdministration }` | Display-formatting helpers for pharmaceutical product records. |
| `useCrfExportActions()` | `{ exportActions, activeExportAction, openExportAction, closeExportAction }` | Export actions contributed by `src/extensions/*/crf-viewer/exportActions.js`, filtered by feature flag. The action list is collected once at module load; `activeExportAction` (the dialog to mount) is per call site. Used by both CRF viewers. |
| `useCrfCompare()` | `{ loadForm, loadFormVersions, loadCollection, loadCollectionVersions, loadFile, fileAsCollection, checkApply, applyItemRow }` | CRF Compare tab (Forms / Collections mode). Each side is a Database or File source. `loadFile(file, { mapperFile, exporter })` POSTs an ODM XML to `crfs.parseOdmXml` (nothing stored) and returns one normalised form per FormDef (synthetic OID uids, version `'file'`, `libraryName` = file name, `fromFile: true`); `fileAsCollection(file, forms)` wraps them for Collections mode. `CrfCompareSelector.vue` parses a file when it is chosen (the user picks the form if the file has several), so Compare does not refetch it. `loadCollection(uid, version)` loads a collection and each of its forms at the pinned version; `compareCollections` in `utils/crfCompare.js` pairs the forms and emits a `collectionForm` header row before each form's rows. `loadForm(uid, version)` fans out form → item groups → items, each fetched at the version its parent pins (max 6 concurrent, memoised per call), and returns a tree normalised by `utils/crfCompare.js`. `loadFormVersions(uid)` returns `[{ version, status }]`, newest first. `checkApply(row, groupRow, direction, sources)` returns a `CRFCompare.cannot_apply.*` key (`source_is_file` / `target_is_file` when either side is a file, so Apply is disabled) or null (target must show the latest version of the item / group); `applyItemRow(...)` copies one differing item row onto the other form (PATCH the item, or replace the group's item list), first creating a Draft if the latest is not one. Payloads are built in `utils/crfCompareApply.js`. |

## Extensions System
- Located in `src/extensions/`
- Each extension is a self-contained module with optional:
  - `router/index.js` - Adds routes via `addExtensionRoutes(routes)` function
  - `crf-viewer/exportActions.js` - Adds export actions to both CRF viewers (`OdmViewer.vue`,
    `OdmBuildingViewer.vue`) through `useCrfExportActions()`; contract in `src/extensions/README.md`
  - Components, views, stores specific to the extension
- Extensions are auto-discovered and loaded at build time

## Internationalization (i18n)
- Plugin: `src/plugins/i18n.js`. The interface languages are English (`en`) and Japanese (`ja`); both are
  bundled, and a message Japanese lacks falls back to English.
- Locale files: `src/locales/<lang>/` — a **directory** per language, not a single file:
  - `src/locales/<lang>/app.json` — UI strings. A new key goes into `en/app.json` **and** `ja/app.json` in the
    same change, and a removed key leaves both: `tests/fixtures/japanese-catalog-parity.test.mjs` fails otherwise.
  - `src/locales/<lang>/api.json` — API field labels. `en/` is generated with `node scripts/updateApiFields.js`,
    do not hand-edit it; `ja/` is translated by hand.
  - `src/locales/<lang>/index.js` — merges and exports the above.
  - There is no `src/locales/en.json`.
- **English is the default, and Japanese appears only when the reader chooses it** (the 日本語 entry of the language
  menu, stored as the account's `language` preference, or the choice handed over from Command Center). Never read the
  browser's language. The rules are in `src/locales/language.js`.
- **The language changes while the page is open.** `appStore` sets `i18n.locale`; nothing reloads. A label that is
  looked up once, at setup or in `data()`, would stay in the old language, so look it up in the template, in a
  function or in a `computed`. `tests/fixtures/japanese-hardcoded-text.test.mjs` checks this, along with English
  text written straight into a component and icon buttons without a name.
- This differs from the parent project, which finds languages by folder and reloads the page when the language
  changes (`applyLanguagePreference`). Keep the version described here when a parent release is merged. The API offers
  the languages in `TRANSLATED_LANGUAGES` (`api/clinical_mdr_api/domain_repositories/preferences_registry.py`).
- Never bind a `data-cy` attribute to a translated text: the system tests find elements by it.
- Use `$t()` function in templates and `t()` in script
- `npm run i18n:report` reports the coverage of Japanese against English (`--list` prints missing and obsolete keys,
  `--check` exits 1 when keys are missing)
- Frontend extensions ship their own `locales/en/` and `locales/ja/` rather than adding keys to the core `app.json`

## Styling
- Vuetify 4 Material Design components
- SCSS configuration: `src/styles/settings.scss` (wired via the `vuetify()` plugin in `vite.config.mjs`)
- Custom styles: `src/styles/`
- Themes live one-file-per-palette in `src/plugins/themes/*.js` (each default-exports
  `{ title, dark, colors }`); `src/plugins/vuetify.js` derives `APP_THEMES`/`THEME_NAMES` from them
  via `import.meta.glob`. Adding a theme is just adding a file — no other file needs editing. Use
  named theme colors (`primary`, `nnBaseBlue`, `nnSeaBlue200`, …) rather than hex literals.

### Global component defaults — read before adding form fields
`src/plugins/vuetify.js` also sets a `defaults` block, and the codebase relies on it completely —
**no `v-text-field` call site in the app passes `variant`.**

- `VTextField`, `VTextarea`, `VSelect`, `VAutocomplete`, `VCombobox`, `VFileInput`, `VNumberInput`
  → `variant: 'outlined'`, `density: 'compact'`, `rounded: 'lg'`
- `VBtn` → `class: 'text-uppercase'`
- `VCheckbox`, `VCheckboxBtn`, `VRadio`, `VRadioGroup`, `VSwitch` → `density: 'compact'`,
  `color: 'primary'`

Do not restate these props on individual components — it is redundant and inconsistent with every
existing call site. Only pass them to deliberately *override* a default. If a button renders
uppercase or a field comes out outlined and you did not ask for it, this block is why.
