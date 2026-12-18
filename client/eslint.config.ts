import { globalIgnores } from 'eslint/config'
import { defineConfigWithVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'
import pluginVue from 'eslint-plugin-vue'
import pluginVitest from '@vitest/eslint-plugin'
import pluginOxlint from 'eslint-plugin-oxlint'
import skipFormatting from 'eslint-config-prettier/flat'

// To allow more languages other than `ts` in `.vue` files, uncomment the following lines:
// import { configureVueProject } from '@vue/eslint-config-typescript'
// configureVueProject({ scriptLangs: ['ts', 'tsx'] })
// More info at https://github.com/vuejs/eslint-config-typescript/#advanced-setup

export default defineConfigWithVueTs(
  {
    name: 'app/files-to-lint',
    files: ['**/*.{vue,ts,mts,tsx}'],
  },

  globalIgnores(['**/dist/**', '**/dist-ssr/**', '**/coverage/**', 'public/**', '**/dev-dist/**']),

  ...pluginVue.configs['flat/essential'],
  vueTsConfigs.recommended,

  {
    ...pluginVitest.configs.recommended,
    // Specs are colocated as `*.spec.ts`; `__tests__/` remains only in features not yet converted.
    files: ['src/**/__tests__/*', 'src/**/*.spec.ts', 'src/**/*.test.ts'],
  },

  // Named handlers only: an inline arrow in a template cannot be named, reused or tested. The rest
  // of the app still carries several hundred, so widening this is its own task rather than a side
  // effect of one feature's refactor.
  {
    files: [
      'src/components/FormSheet.vue',
      'src/features/annotations/components/import/*.vue',
      'src/features/collection/components/CollectionMembershipList.vue',
      'src/features/book/components/metadata-match/*.vue',
      'src/features/book/components/merge/*.vue',
      'src/features/book/components/link/*.vue',
      'src/features/book/components/DeleteBookDialog.vue',
      'src/components/browse-header/*.vue',
      'src/features/api-keys/**/*.vue',
      'src/features/reader/comfort/**/*.vue',
      'src/features/reader/media-overlay/**/*.vue',
      'src/features/read-along-pairs/**/*.vue',
      'src/features/bulk-request/**/*.vue',
      'src/features/tools/read-along/**/*.vue',
      'src/features/goodreads/**/*.vue',
      'src/features/discover/**/*.vue',
      'src/features/book-requests/components/BookMissingFormatRequest.vue',
      'src/features/reader/epub/components/ReaderSettingsPanel.vue',
      'src/features/settings/EbookSettings.vue',
    ],
    rules: { 'vue/v-on-handler-style': ['error', ['method', 'inline']] },
  },

  {
    files: ['src/components/ui/**/*.vue'],
    rules: {
      'vue/multi-word-component-names': 'off',
    },
  },

  {
    files: ['src/**/*.{vue,ts,mts,tsx}'],
    ignores: ['src/lib/clipboard.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "MemberExpression[property.name='clipboard'][object.name='navigator'], MemberExpression[property.value='clipboard'][object.name='navigator'], MemberExpression[property.name='clipboard'][object.property.name='navigator'], MemberExpression[property.value='clipboard'][object.property.name='navigator']",
          message: "Use copyToClipboard from '@/lib/clipboard' so copy actions work on HTTP/self-hosted origins.",
        },
        {
          selector:
            "CallExpression[callee.property.name='execCommand'][arguments.0.value='copy'], CallExpression[callee.property.value='execCommand'][arguments.0.value='copy']",
          message: "Use copyToClipboard from '@/lib/clipboard' instead of adding another copy fallback.",
        },
        {
          selector: "ImportDeclaration[source.value='@lucide/vue'] > ImportNamespaceSpecifier",
          message: 'A namespace import puts every Lucide icon on every page. Import icons by name, and render stored icon names with AppIcon.',
        },
      ],
    },
  },

  // Only AppChart registers the chart types and applies the theme, and keeping echarts behind it is
  // what keeps the library out of the first page load.
  {
    files: ['src/**/*.{vue,ts,mts,tsx}'],
    ignores: ['src/components/charts/AppChart.vue', 'src/lib/echarts-setup.ts', 'src/**/__tests__/*', 'src/**/*.spec.ts', 'src/**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'vue-echarts', allowTypeImports: true, message: 'Render charts with AppChart from @/components/charts/AppChart.vue.' }],
          patterns: [
            {
              group: ['echarts', 'echarts/*'],
              allowTypeImports: true,
              message: 'Render charts with AppChart from @/components/charts/AppChart.vue.',
            },
          ],
        },
      ],
    },
  },

  // randomUUID exists only in secure contexts, so a self-hosted install opened over plain HTTP throws
  // on the first call. A separate rule from the one above, because a second no-restricted-syntax
  // block would replace that block's options rather than add to them.
  {
    files: ['src/**/*.{vue,ts,mts,tsx}'],
    ignores: ['src/lib/uuid.ts', 'src/**/__tests__/*', 'src/**/*.spec.ts', 'src/**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'randomUUID',
          message: "Use createUuid from '@/lib/uuid' so IDs can be created on HTTP/self-hosted origins.",
        },
      ],
    },
  },

  // A page title has one home, PageTitleRow (its `hero` mode for a title inside a page hero), so the
  // heading level, the phone menu button and the search stay the same on every page.
  {
    files: ['src/**/*.vue'],
    ignores: ['src/components/page-header/PageTitleRow.vue'],
    rules: {
      'vue/no-restricted-html-elements': [
        'error',
        { element: 'h1', message: 'Render a page title with PageTitleRow (hero mode for a title inside a page hero).' },
      ],
    },
  },

  // A picture has one home per kind: a book's cover is BookCoverArtwork, a cover being picked or shown
  // full size is CoverCandidateImage, a provider's icon is ProviderIcon. The list below is every file
  // allowed to draw an <img>; adding to it is a change of its own, with its reason.
  {
    files: ['src/**/*.vue'],
    ignores: [
      'src/components/ProviderIcon.vue',
      'src/components/UserAvatar.vue',
      'src/features/book/components/BookCoverArtwork.vue',
      'src/features/book/components/CoverCandidateImage.vue',
      // Older cover parts, still to be rebuilt on BookCoverArtwork (own bead).
      'src/features/book/components/BookCoverImage.vue',
      'src/features/book/components/CoverFill.vue',
      // Author pictures, still to be brought onto AuthorPortrait (own bead).
      'src/features/author/components/AuthorPortrait.vue',
      'src/features/author/components/AuthorHeader.vue',
      'src/features/author/components/AuthorMatchRow.vue',
      'src/features/author/components/AuthorMatchDetail.vue',
      // Comic pages in the reader and the pictures of the what's new notes are not book covers.
      'src/features/reader/cbz/CbzReaderView.vue',
      'src/features/reader/cbz/components/ComicNoteDialog.vue',
      'src/features/reader/cbz/components/ComicNoteRow.vue',
      'src/features/whats-new/components/HighlightItem.vue',
      'src/features/whats-new/components/ImageLightbox.vue',
    ],
    rules: {
      'vue/no-restricted-syntax': [
        'error',
        {
          selector: "VElement[rawName='img']",
          message:
            'Draw a book cover with BookCoverArtwork, a cover being picked or zoomed with CoverCandidateImage, a provider icon with ProviderIcon.',
        },
      ],
    },
  },

  ...pluginOxlint.buildFromOxlintConfigFile('.oxlintrc.json'),

  skipFormatting,
)
