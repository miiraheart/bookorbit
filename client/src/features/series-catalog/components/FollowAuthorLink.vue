<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'
import { UserRoundPlus } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { SERIES_CATALOG_MESSAGE_ROOT, installSeriesCatalogMessages } from '../i18n'

installSeriesCatalogMessages()

/** "Follow new books" on an author page: opens Following with this author searched on Hardcover. */
defineProps<{ name: string }>()
const { t } = useI18n()
</script>

<template>
  <Button variant="outline" size="sm" as-child data-testid="author-follow-link">
    <RouterLink :to="{ name: 'following', query: { author: name } }">
      <UserRoundPlus class="size-4" aria-hidden="true" />
      {{ t(`${SERIES_CATALOG_MESSAGE_ROOT}.following.followAuthor`) }}
    </RouterLink>
  </Button>
</template>
