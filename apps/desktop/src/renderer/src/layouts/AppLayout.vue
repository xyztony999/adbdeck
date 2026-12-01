<script setup lang="ts">
// 应用布局（PageSpec 1.2 / 6.1）：侧栏（280px）+ 主区（当前设备条 + 路由出口）
import DeviceSidebar from '@/components/DeviceSidebar.vue';
import CurrentDeviceBar from '@/components/CurrentDeviceBar.vue';
</script>

<template>
  <div class="layout">
    <DeviceSidebar />
    <section class="layout__main">
      <CurrentDeviceBar />
      <div class="layout__view">
        <router-view />
      </div>
    </section>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  height: 100%;
  min-height: 0;
}
.layout__main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.layout__view {
  flex: 1;
  min-height: 0;
}
</style>
