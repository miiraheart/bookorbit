<script setup lang="ts">
withDefaults(defineProps<{ size?: number }>(), { size: 14 })
</script>

<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    data-icon="playlist"
  >
    <path d="M4 6h10" />
    <path d="M4 10h7" />
    <path d="M4 14h5" />
    <path d="M14 12l6 4-6 4Z" />
  </svg>
</template>
