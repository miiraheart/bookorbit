<script setup lang="ts">
import { ref, watch } from 'vue'

/**
 * A provider's or a sign-in service's icon: a metadata source, a link out, an OpenID provider. When
 * there is no icon, or it fails to load, the caller's fallback (a letter, a lucide icon) shows
 * instead. Size and fit come from the caller's class, which lands on the image.
 */
defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{ src: string | null | undefined; alt?: string }>(), { alt: '' })

const failed = ref(false)

watch(
  () => props.src,
  () => {
    failed.value = false
  },
)

function handleError() {
  failed.value = true
}
</script>

<template>
  <img v-if="src && !failed" v-bind="$attrs" :src="src" :alt="alt" @error="handleError" />
  <span v-else-if="alt" role="img" :aria-label="alt"><slot name="fallback" /></span>
  <slot v-else name="fallback" />
</template>
