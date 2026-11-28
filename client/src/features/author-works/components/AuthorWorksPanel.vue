<script setup lang="ts">
import { useAuthorWorks } from '../composables/useAuthorWorks'
import AuthorWorksRow from './AuthorWorksRow.vue'

/** The author page's "Not in your library" block, under the books it already lists. */
const props = defineProps<{ authorId: number }>()

const state = useAuthorWorks(() => (Number.isFinite(props.authorId) ? { authorId: props.authorId } : null))
</script>

<template>
  <section v-if="state.remote.length > 0" class="mt-4 rounded-lg border border-border/70 bg-card/60 p-3" data-testid="author-works-panel">
    <AuthorWorksRow :state="state" layout="grid" />
  </section>
</template>
