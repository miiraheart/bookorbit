<script setup lang="ts">
import { computed, toRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { BookOpen, Check, CircleAlert, Headphones, Library, Loader2, Users } from '@lucide/vue'
import { Permission, type BookDetail } from '@bookorbit/types'
import { usePermissions } from '@/features/auth/composables/usePermissions'
import { useGetCompleteAccess } from '@/features/bulk-request/composables/useGetCompleteAccess'
import { useBookRequestProgress } from '../composables/useBookRequestProgress'
import { useBookRequestVisibility } from '../composables/useBookRequestVisibility'
import { useMissingFormatRequest } from '../composables/useMissingFormatRequest'
import { submitFailureText } from '../composables/useRequestSubmission'
import { announcePossiblyOwned, possiblyOwnedRefusal } from '../possiblyOwned'
import { BOOK_SUGGESTED_ACTION_CLASS } from '@/features/book/lib/book-action-class'
import GetCompleteButton from '@/features/bulk-request/components/GetCompleteButton.vue'
import { BULK_REQUEST_MESSAGE_ROOT, installBulkRequestMessages } from '@/features/bulk-request/i18n'
import { libraryBookPayload } from '@/features/bulk-request/lib/payload'

/**
 * The format a book does not have yet, offered beside the book's own actions: an ebook's missing
 * audiobook, or an audiobook's missing ebook. Requesting it here names this book, so when the new
 * format arrives it is linked to the book as the same work, and joins the book's own folder when
 * that library is where the format is kept. The action says which it will do, follows the request
 * once made, and points at a copy that already holds the format: in place of the action only when
 * the server is certain of it, and beside the action when it is only a likely match.
 */
const props = defineProps<{ book: BookDetail }>()

const { t } = useI18n()
const router = useRouter()
const { hasPermission } = usePermissions()
const canGetComplete = useGetCompleteAccess()
const { showBookRequests } = useBookRequestVisibility()

const enabled = computed(() => hasPermission(Permission.BookRequestAccess) && showBookRequests.value)
const { missing, state, requestId, requestStatus, ownedBookId, possiblyOwnedBookId, ownedLibraryName, destination, submitting, request } =
  useMissingFormatRequest(toRef(props, 'book'), enabled)

const visible = computed(() => enabled.value && missing.value !== null)
const completePayload = computed(() => libraryBookPayload(props.book))
installBulkRequestMessages()
const { progressByRequest } = useBookRequestProgress()
/** A followed request's download, ticking live from the requests socket. */
const downloadPercent = computed(() => {
  const tick = requestId.value !== null ? progressByRequest.value[requestId.value] : undefined
  return tick?.status === 'downloading' ? tick.progressPercent : null
})
const audio = computed(() => missing.value === 'audiobook')
const icon = computed(() => (audio.value ? Headphones : BookOpen))
const groupLabel = computed(() => (audio.value ? t('bookRequests.missingFormat.labelAudiobook') : t('bookRequests.missingFormat.labelEbook')))

const actionLabel = computed(() => {
  if (state.value === 'joinable') return t('bookRequests.search.joinRequest')
  if (state.value === 'failed') return t('bookRequests.missingFormat.retry')
  return audio.value ? t('bookRequests.missingFormat.getAudiobook') : t('bookRequests.missingFormat.getEbook')
})
const actionAriaLabel = computed(() => {
  if (state.value === 'joinable') return audio.value ? t('bookRequests.missingFormat.joinAudiobook') : t('bookRequests.missingFormat.joinEbook')
  if (state.value === 'failed') return audio.value ? t('bookRequests.missingFormat.retryAudiobook') : t('bookRequests.missingFormat.retryEbook')
  return actionLabel.value
})
const canAct = computed(() => state.value === 'new' || state.value === 'joinable' || state.value === 'failed')

const statusText = computed(() => {
  if (state.value === 'owned') {
    const kind = audio.value ? t('bookRequests.missingFormat.ownedAudiobook') : t('bookRequests.missingFormat.ownedEbook')
    return ownedLibraryName.value ? t('bookRequests.missingFormat.ownedIn', { kind, library: ownedLibraryName.value }) : kind
  }
  if ((state.value === 'following' || state.value === 'failed') && requestStatus.value) {
    const status =
      state.value === 'following' && downloadPercent.value !== null
        ? t(`${BULK_REQUEST_MESSAGE_ROOT}.live.downloading`, { percent: downloadPercent.value })
        : t(`bookRequests.status.${requestStatus.value}`)
    return audio.value ? t('bookRequests.missingFormat.audiobookStatus', { status }) : t('bookRequests.missingFormat.ebookStatus', { status })
  }
  if (state.value === 'following') return t('bookRequests.missingFormat.requested')
  if (state.value === 'joinable') return t('bookRequests.missingFormat.requestedBySomeone')
  return null
})

/** Where the format will land, said before it is asked for and while the request is under way. */
const destinationText = computed(() => {
  if (state.value === 'owned' || state.value === 'checking' || state.value === 'joinable') return null
  const target = destination.value
  if (target.kind === 'joins') return t('bookRequests.missingFormat.landsBeside', { library: target.libraryName })
  return target.kind === 'links' ? t('bookRequests.missingFormat.linksTo') : null
})

const failed = computed(() => state.value === 'failed')
const anotherCopyAriaLabel = computed(() =>
  audio.value ? t('bookRequests.missingFormat.getAnotherAudiobook') : t('bookRequests.missingFormat.getAnotherEbook'),
)
const possiblyOwnedText = computed(() =>
  audio.value ? t('bookRequests.missingFormat.possiblyOwnedAudiobook') : t('bookRequests.missingFormat.possiblyOwnedEbook'),
)

function handleRequestOnce() {
  void handleRequest(false)
}

function handleRequestAnyway() {
  void handleRequest(true)
}

async function handleRequest(requestAnyway: boolean) {
  if (submitting.value) return
  const { result, failure } = await request({ requestAnyway })
  const held = possiblyOwnedRefusal(failure)
  if (held) {
    announcePossiblyOwned(
      t,
      (bookId) => void router.push({ name: 'book-detail', params: { bookId } }),
      held,
      () => void handleRequest(true),
    )
    return
  }
  if (!result) {
    toast.error(t('bookRequests.search.submitFailed'), { description: submitFailureText(failure, t) ?? undefined })
    return
  }
  // The server settled it on a copy it is sure of; another edition may still be wanted on purpose.
  if (!result.subscribed && result.request.status === 'available' && !requestAnyway) {
    toast.success(t('bookRequests.search.alreadyInLibrary'), {
      action: { label: t('bookRequests.search.requestAnywayAction'), onClick: () => void handleRequest(true) },
    })
    return
  }
  if (result.subscribed) {
    const id = result.request.id
    toast.success(t('bookRequests.search.joinedExisting'), {
      action: {
        label: t('bookRequests.rowMenu.open'),
        onClick: () => void router.push({ name: 'book-request-detail', params: { id }, query: { tab: 'mine' } }),
      },
    })
    return
  }
  toast.success(t('bookRequests.search.submitted'))
}
</script>

<template>
  <div
    v-if="visible"
    class="mt-2 rounded-md border border-dashed border-border px-2.5 py-2"
    data-test="missing-format"
    role="group"
    :aria-label="groupLabel"
  >
    <div v-if="state === 'checking'" class="flex h-9 items-center gap-2 text-xs text-muted-foreground" role="status">
      <Loader2 :size="13" class="motion-safe:animate-spin" aria-hidden="true" />
      {{ groupLabel }}
    </div>

    <template v-else>
      <div v-if="statusText" class="flex min-w-0 items-center gap-2 text-xs text-foreground" role="status" data-test="missing-format-status">
        <Library v-if="state === 'owned'" :size="13" class="shrink-0 text-muted-foreground" aria-hidden="true" />
        <CircleAlert v-else-if="failed" :size="13" class="shrink-0 text-destructive" aria-hidden="true" />
        <Check v-else-if="state === 'following'" :size="13" class="shrink-0 text-primary" aria-hidden="true" />
        <Users v-else-if="state === 'joinable'" :size="13" class="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span class="min-w-0 flex-1 line-clamp-2 break-words leading-snug">{{ statusText }}</span>
        <RouterLink
          v-if="state === 'owned' && ownedBookId !== null"
          :to="{ name: 'book-detail', params: { bookId: ownedBookId } }"
          class="shrink-0 rounded-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {{ t('bookRequests.missingFormat.open') }}
        </RouterLink>
        <RouterLink
          v-else-if="(state === 'following' || failed) && requestId !== null"
          :to="{ name: 'book-request-detail', params: { id: requestId }, query: { tab: 'mine' } }"
          class="shrink-0 rounded-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {{ t('bookRequests.missingFormat.viewRequest') }}
        </RouterLink>
      </div>

      <button
        v-if="state === 'owned'"
        type="button"
        data-test="missing-format-another"
        class="mt-1.5 rounded-xs text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
        :disabled="submitting"
        :aria-label="anotherCopyAriaLabel"
        @click="handleRequestAnyway"
      >
        {{ t('bookRequests.missingFormat.getAnotherCopy') }}
      </button>

      <div
        v-if="canAct && possiblyOwnedBookId !== null"
        class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
        :class="statusText ? 'mt-2' : ''"
        role="status"
        data-test="missing-format-hint"
      >
        <Library :size="13" class="shrink-0" aria-hidden="true" />
        <span class="min-w-0 flex-1 line-clamp-2 break-words leading-snug">{{ possiblyOwnedText }}</span>
        <RouterLink
          :to="{ name: 'book-detail', params: { bookId: possiblyOwnedBookId } }"
          class="shrink-0 rounded-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {{ t('bookRequests.missingFormat.open') }}
        </RouterLink>
      </div>

      <button
        v-if="canAct"
        type="button"
        data-test="missing-format-action"
        :class="[BOOK_SUGGESTED_ACTION_CLASS, statusText || possiblyOwnedBookId !== null ? 'mt-2' : '']"
        :disabled="submitting"
        :aria-label="actionAriaLabel"
        @click="handleRequestOnce"
      >
        <Loader2 v-if="submitting" :size="15" class="relative z-10 motion-safe:animate-spin" aria-hidden="true" />
        <component :is="icon" v-else :size="15" class="relative z-10 text-primary" aria-hidden="true" />
        <span class="relative z-10">{{ actionLabel }}</span>
      </button>

      <div v-if="canAct && canGetComplete" class="mt-2" data-test="missing-format-complete">
        <GetCompleteButton :payload="completePayload" />
      </div>

      <p v-if="destinationText" class="mt-1.5 text-[11px] leading-snug text-muted-foreground" data-test="missing-format-destination">
        {{ destinationText }}
      </p>
    </template>
  </div>
</template>
