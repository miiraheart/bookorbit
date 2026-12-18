<script setup lang="ts">
import { computed, ref } from 'vue'
import { BookOpen, Pencil, Trash2 } from '@lucide/vue'
import { WORD_STATUSES, type UpdateWordRequest, type Word, type WordStatus } from '@bookorbit/types'
import { useWordsI18n } from '../i18n'

const props = defineProps<{ word: Word }>()
const emit = defineEmits<{ update: [patch: UpdateWordRequest]; remove: [] }>()

const { wt } = useWordsI18n()
const editing = ref(false)
const draft = ref({ translations: '', notes: '', definition: '' })

function startEdit() {
  draft.value = { translations: props.word.translations.join(', '), notes: props.word.notes ?? '', definition: props.word.definition ?? '' }
  editing.value = true
}

function saveEdit() {
  emit('update', {
    translations: draft.value.translations
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    notes: draft.value.notes.trim() || null,
    definition: draft.value.definition.trim() || null,
  })
  editing.value = false
}

function handleCancelEdit() {
  editing.value = false
}

function handleRemove() {
  emit('remove')
}

const morePlaces = computed(() => Math.max(0, props.word.occurrenceCount - props.word.occurrences.length))

function setStatus(status: WordStatus) {
  if (status !== props.word.status) emit('update', { status })
}

function readerLink(occurrence: Word['occurrences'][number]) {
  if (!occurrence.bookFileId) return { name: 'book-detail', params: { id: occurrence.bookId } }
  return {
    name: 'reader',
    params: { bookId: occurrence.bookId, fileId: occurrence.bookFileId },
    query: { format: 'epub', ...(occurrence.cfi ? { cfi: occurrence.cfi } : {}) },
  }
}

const chip =
  'h-7 rounded-full border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/55'
const field = 'mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground'
</script>

<template>
  <article class="rounded-xl border border-border bg-card p-4" :data-word-id="word.id">
    <div class="flex flex-wrap items-start gap-x-3 gap-y-1">
      <div class="min-w-0 flex-1">
        <h3 class="text-base font-semibold text-foreground" lang="fr">{{ word.lemma }}</h3>
        <p class="text-sm text-foreground">{{ word.translations.join(', ') || '…' }}</p>
      </div>
      <div class="flex gap-1" role="group" :aria-label="wt('statusLabel')">
        <button
          v-for="status in WORD_STATUSES"
          :key="status"
          type="button"
          :class="[chip, word.status === status ? 'border-foreground bg-foreground text-background' : 'border-border text-foreground hover:bg-muted']"
          :aria-pressed="word.status === status"
          @click="setStatus(status)"
        >
          {{ wt(`status.${status}`) }}
        </button>
      </div>
      <div class="flex gap-1">
        <button
          type="button"
          class="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          :aria-label="wt('page.edit')"
          @click="startEdit"
        >
          <Pencil :size="15" />
        </button>
        <button
          type="button"
          class="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-destructive"
          :aria-label="wt('page.delete')"
          @click="handleRemove"
        >
          <Trash2 :size="15" />
        </button>
      </div>
    </div>

    <p v-if="word.definition && !editing" lang="fr" class="mt-2 text-sm text-muted-foreground">{{ word.definition }}</p>
    <p v-if="word.notes && !editing" class="mt-1 whitespace-pre-line text-sm text-muted-foreground">{{ word.notes }}</p>

    <form v-if="editing" class="mt-3 space-y-2" @submit.prevent="saveEdit">
      <label class="block text-xs font-medium text-muted-foreground"
        >{{ wt('page.translationsLabel') }}<input v-model="draft.translations" :class="field"
      /></label>
      <label class="block text-xs font-medium text-muted-foreground"
        >{{ wt('page.definitionLabel') }}<textarea v-model="draft.definition" rows="2" :class="field" />
      </label>
      <label class="block text-xs font-medium text-muted-foreground"
        >{{ wt('page.notesLabel') }}<textarea v-model="draft.notes" rows="2" :class="field" />
      </label>
      <div class="flex justify-end gap-2">
        <button type="button" class="h-8 rounded-lg px-3 text-sm hover:bg-muted" @click="handleCancelEdit">{{ wt('page.cancel') }}</button>
        <button type="submit" class="h-8 rounded-lg bg-primary px-3 text-sm text-primary-foreground">{{ wt('page.saveChanges') }}</button>
      </div>
    </form>

    <ul class="mt-3 space-y-2 border-t border-border pt-3">
      <li v-for="occurrence in word.occurrences" :key="occurrence.id" class="text-sm">
        <p lang="fr" class="text-foreground">« {{ occurrence.sentence }} »</p>
        <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span>{{ [occurrence.bookTitle, occurrence.chapterTitle].filter(Boolean).join(' · ') }}</span>
          <router-link
            v-if="occurrence.bookTitle !== null"
            :to="readerLink(occurrence)"
            class="inline-flex items-center gap-1 text-primary hover:underline"
          >
            <BookOpen :size="12" />{{ wt('page.openInBook') }}
          </router-link>
        </p>
      </li>
    </ul>
    <p v-if="morePlaces > 0" class="mt-2 text-xs text-muted-foreground" data-testid="word-more-places">
      {{ wt('page.morePlaces', { count: morePlaces }) }}
    </p>
  </article>
</template>
