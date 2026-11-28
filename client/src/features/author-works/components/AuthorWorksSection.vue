<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { AuthorWorksState } from '../composables/useAuthorWorks'
import { AUTHOR_WORKS_MESSAGE_ROOT, installAuthorWorksMessages } from '../i18n'
import AuthorWorksRow from './AuthorWorksRow.vue'

installAuthorWorksMessages()

/** The "By author" tab of a book: the owned shelf it already had, in the slot, then the works not owned. */
withDefaults(defineProps<{ state: AuthorWorksState; hasOwned: boolean; size?: 'md' | 'lg' }>(), { size: 'md' })

const { t } = useI18n()
</script>

<template>
  <div class="flex flex-col gap-5">
    <div v-if="hasOwned">
      <h3 v-if="state.remote.length > 0" class="mb-2 text-sm font-semibold text-foreground" data-testid="author-works-owned-heading">
        {{ t(`${AUTHOR_WORKS_MESSAGE_ROOT}.inLibrary`) }}
      </h3>
      <slot />
    </div>
    <AuthorWorksRow :state="state" layout="strip" :size="size" />
  </div>
</template>
