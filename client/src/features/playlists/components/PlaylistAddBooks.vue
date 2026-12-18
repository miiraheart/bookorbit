<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Plus, Search } from '@lucide/vue'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useGlobalSearch } from '@/features/book/composables/useGlobalSearch'
import BookCoverImage from '@/features/book/components/BookCoverImage.vue'
import { usePlaylistText } from '../i18n'

/** Search the library and add a book to this playlist in one tap. */
const props = defineProps<{ heldBookIds: number[] }>()
const emit = defineEmits<{ add: [bookId: number] }>()

const pt = usePlaylistText()
const query = ref('')
const search = useGlobalSearch(query)
const held = computed(() => new Set(props.heldBookIds))

function handleAdd(bookId: number) {
  emit('add', bookId)
}
</script>

<template>
  <div class="rounded-lg border border-border bg-card/80 p-3 backdrop-blur-sm" data-testid="playlist-add-books">
    <label class="relative block">
      <Search class="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input v-model="query" class="pl-8" :placeholder="pt('detail.searchPlaceholder')" autofocus />
    </label>
    <div v-if="query.trim()" class="mt-2 max-h-80 overflow-y-auto">
      <div v-if="search.loading.value" class="space-y-2 py-1.5" aria-busy="true">
        <Skeleton v-for="n in 3" :key="n" class="h-10" />
      </div>
      <p v-else-if="search.settled.value && search.results.value.length === 0" class="py-3 text-center text-xs text-muted-foreground">
        {{ pt('detail.noResults') }}
      </p>
      <ul v-else class="divide-y divide-border">
        <li v-for="book in search.results.value" :key="book.id" class="flex items-center gap-3 py-1.5">
          <BookCoverImage :book-id="book.id" :version="book.coverVersion" class="h-10 w-7 shrink-0 rounded-sm object-cover" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm">{{ book.title }}</span>
            <span class="block truncate text-xs text-muted-foreground">{{ book.authors.join(', ') }}</span>
          </span>
          <span v-if="held.has(book.id)" class="flex items-center gap-1 text-xs text-primary"
            ><Check class="size-3.5" />{{ pt('picker.inList') }}</span
          >
          <button
            v-else
            class="flex h-8 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-muted"
            :data-testid="`playlist-add-${book.id}`"
            @click="handleAdd(book.id)"
          >
            <Plus class="size-3.5" />
            {{ pt('detail.add') }}
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
