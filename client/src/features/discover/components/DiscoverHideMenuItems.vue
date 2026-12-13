<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { EyeOff, UserX } from '@lucide/vue'
import type { DiscoverItem } from '@bookorbit/types'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useDiscoverHidden } from '../composables/useDiscoverHidden'
import { DISCOVER_MESSAGE_ROOT } from '../i18n'

/** "Not interested in this book" and "Hide author" for each of its authors, in a Discover book's menu. */
const props = defineProps<{ item: Pick<DiscoverItem, 'key' | 'title' | 'authors'> }>()

const { t } = useI18n()
const hidden = useDiscoverHidden()

function handleHideBook() {
  hidden.hideBook(props.item)
}
</script>

<template>
  <DropdownMenuSeparator />
  <DropdownMenuItem data-testid="discover-hide-book" @click="handleHideBook">
    <EyeOff class="size-4" aria-hidden="true" />
    {{ t(`${DISCOVER_MESSAGE_ROOT}.hidden.notInterested`) }}
  </DropdownMenuItem>
  <DropdownMenuItem v-for="name in props.item.authors" :key="name" data-testid="discover-hide-author" @click="hidden.hideAuthor(name)">
    <UserX class="size-4" aria-hidden="true" />
    <span class="truncate">{{ t(`${DISCOVER_MESSAGE_ROOT}.hidden.hideAuthor`, { name }) }}</span>
  </DropdownMenuItem>
</template>
