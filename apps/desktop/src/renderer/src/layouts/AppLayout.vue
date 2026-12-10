<script setup lang="ts">
// 应用布局（PageSpec 1.2 / 6.1；蓝本真客户端化）：标题栏常驻顶边，其下是 侧栏（设备与导航）+ 主区（当前设备条 + 路由出口）。
// 视口固定、不整页滚动：文档型页面在 .page 内滚，工作台页面把滚动收进内部面板。
import AppTitleBar from '@/components/AppTitleBar.vue';
import CurrentDeviceBar from '@/components/CurrentDeviceBar.vue';
import DeviceSidebar from '@/components/DeviceSidebar.vue';
</script>

<template>
  <div class="layout">
    <AppTitleBar />
    <div class="layout__body">
      <DeviceSidebar />
      <section class="layout__main">
        <CurrentDeviceBar />
        <div class="layout__view">
          <router-view />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.layout__body {
  display: flex;
  flex: 1;
  min-height: 0;
}
.layout__main {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.layout__view {
  flex: 1;
  min-height: 0;
}
</style>
