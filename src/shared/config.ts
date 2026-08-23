export const config = {
  app: {
    name: 'Excel订单工作台',
    dataDir: 'Quanto Data',
  },
  company: {
    maxRecent: 10,
  },
  build: {
    winName: 'OrderDesk',
    macCategory: 'public.app-category.finance',
    bundleId: 'com.xinmao.orderdesk',
    author: 'Madhur Goyal',
    description: '本地运行的 Excel 订单工作台',
    executableName: 'orderdesk',
    exeSetup: 'Excel订单工作台-Setup.exe',
  },
};
