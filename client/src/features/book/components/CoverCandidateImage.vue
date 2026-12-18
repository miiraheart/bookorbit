<script setup lang="ts">
/**
 * A cover picture that is not drawn as a book's own cover: a provider's or a release's cover being
 * picked or compared, or a cover or a portrait opened full size. It shows exactly what the source gives, with no
 * placeholder and no display mode; size, fit and listeners come from the caller. A book's cover
 * anywhere else goes through BookCoverArtwork.
 */
withDefaults(defineProps<{ src: string | null; alt?: string }>(), { alt: '' })
</script>

<template>
  <img :src="src ?? undefined" :alt="alt" />
</template>
