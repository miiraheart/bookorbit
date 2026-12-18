<script setup lang="ts">
import 'vue-sonner/style.css'
import { Toaster as Sonner } from 'vue-sonner'
</script>

<template>
  <Sonner
    class="toaster group"
    v-bind="$attrs"
    :toast-options="{
      classes: {
        toast:
          'group toast group-[.toaster]:bg-(--overlay-sheet-fill) group-[.toaster]:text-foreground group-[.toaster]:border-(--overlay-sheet-edge) group-[.toaster]:shadow-(--overlay-sheet-shadow)',
        description: 'group-[.toast]:text-muted-foreground',
        actionButton: 'group-[.toast]:bg-primary group-[.toast]:text-primary-foreground',
        cancelButton: 'group-[.toast]:bg-muted group-[.toast]:text-muted-foreground',
      },
    }"
  />
</template>
