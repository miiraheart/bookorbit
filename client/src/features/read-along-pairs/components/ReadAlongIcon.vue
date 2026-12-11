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
    data-icon="read-along"
  >
    <path d="M4 13v-2a8 8 0 0 1 16 0v2" />
    <path d="M4 13c2.7-1 5.3-1 8 .5V21c-2.7-1.5-5.3-1.5-8-.5Z" />
    <path d="M20 13c-2.7-1-5.3-1-8 .5V21c2.7-1.5 5.3-1.5 8-.5Z" />
  </svg>
</template>
