# EcoBite Customer App

React Native + Expo + Expo Router + TypeScript. Surplus-food marketplace with customer self-pickup.

```bash
npm install
npx expo start      # or: npm run web / android / ios
npx tsc --noEmit
npm run verify      # foundation checks: routes, mock payment/order/pickup/AI services
```

Naming: the project is **EcoBite Customer App** (package `ecobite-customer-app`). The working folder on the original machine is spelled `Ecobite-custumer-app`; the folder name has no effect on the code, so renaming it is optional.

See `docs/` (MVP, ARCHITECTURE, AI-FLOW) and `CLAUDE.md`.

Cách chạy:
Pull nhánh main mới nhất của cả hai repo EcoBite và Ecobite-Dashboard, sau đó mở 3 terminal để chạy backend, app và dashboard:

1. Backend: vào thư mục EcoBite/backend, chạy npm install. Rồi chạy npm run start:dev. Backend chạy ở cổng 3000.

2. App khách hàng: tại thư mục gốc EcoBite, chạy npm install. Tạo .env.local với EXPO_PUBLIC_API_URL=http://localhost:3000/api, rồi chạy npm start và nhấn w để mở bản web. Nếu chạy trên điện thoại, thay localhost bằng IP LAN của máy chạy backend và kết nối cùng Wi-Fi.

3. Dashboard: vào thư mục Ecobite-Dashboard, chạy npm install. Tạo .env.local gồm VITE_API_URL=http://localhost:3000/api và VITE_DEMO_MODE=false, rồi chạy npm run dev. Mở http://localhost:5174. Có thể đăng ký tài khoản nhà hàng mới tại /register; tài khoản khách hàng thông thường chưa được cấp quyền sẽ không đăng nhập dashboard được.
