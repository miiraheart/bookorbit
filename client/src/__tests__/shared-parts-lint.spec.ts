// @vitest-environment node
import { join } from 'node:path'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const CLIENT = process.cwd()
const eslint = new ESLint({ cwd: CLIENT, overrideConfigFile: join(CLIENT, 'eslint.config.ts') })

async function ruleHits(path: string, template: string): Promise<string[]> {
  const [result] = await eslint.lintText(`<template>\n${template}\n</template>\n`, { filePath: join(CLIENT, path) })
  return (result?.messages ?? []).map((message) => message.ruleId ?? 'fatal')
}

/**
 * Fork rules, enforced here rather than in a rules file: a page title is PageTitleRow, so a raw
 * <h1> anywhere else fails the lint; a picture is drawn by one of the image parts (a book's cover by
 * BookCoverArtwork), so a raw <img> anywhere else fails too.
 */
describe('shared parts lint', () => {
  it('fails a raw h1 in a feature component', async () => {
    expect(await ruleHits('src/features/example/ExampleView.vue', '<h1 class="text-xl">Title</h1>')).toContain('vue/no-restricted-html-elements')
  })

  it('lets PageTitleRow render the heading', async () => {
    expect(await ruleHits('src/components/page-header/PageTitleRow.vue', '<h1>Title</h1>')).not.toContain('vue/no-restricted-html-elements')
  })

  it('leaves other headings alone', async () => {
    expect(await ruleHits('src/features/example/ExampleView.vue', '<h2>Section</h2>')).not.toContain('vue/no-restricted-html-elements')
  })

  it('fails a raw img in a feature component', async () => {
    expect(await ruleHits('src/features/example/ExampleRow.vue', '<img :src="cover" alt="" />')).toContain('vue/no-restricted-syntax')
  })

  it('lets the image parts draw pictures', async () => {
    for (const part of [
      'src/features/book/components/BookCoverArtwork.vue',
      'src/features/book/components/CoverCandidateImage.vue',
      'src/components/ProviderIcon.vue',
    ]) {
      expect(await ruleHits(part, '<img :src="src" alt="" />')).not.toContain('vue/no-restricted-syntax')
    }
  })
})
