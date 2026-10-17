# Personalized home recommendations

The green “Dành riêng cho bạn” panel sits below the home categories. It uses the signed-in customer's backend order history and account-synced restaurant favorites. It refreshes history when Home gains focus, reacts immediately to favorites, and uses the live catalog's available stock. Order results are scoped to the account and ignored after the screen loses focus or the account changes.

The recommendation engine ranks repeat purchases, favorite restaurants, previously ordered restaurants, and related restaurant categories. Repeat purchases count distinct orders, not quantities in one order. Only paid, preparing, ready, QR-verified, and collected orders contribute. Cancelled, expired, and unpaid orders are ignored. Each card explains its strongest matching signal. Customers without matching history or favorites see discovery suggestions labeled “Khám phá món mới”. History failures are disclosed without blocking the catalog or favorites.

This is an explainable recommendation algorithm; it does not call a generative AI provider or infer a customer's budget. It uses existing account data without adding a new external service. Hearts save restaurant favorites, matching the rest of the app. Cards open the current food/bag details; “Xem tất cả” expands the list.

Personalized recommendations are not restricted by distance. The separate “Nhà hàng gần bạn” section keeps its 10 km verified-location filter. The random “Các món bạn có thể thích” section remains below “Phổ biến hôm nay”.
