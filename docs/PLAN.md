# Sealpad: kế hoạch và thiết kế

Launchpad tự phục vụ trên BNB Chain. Ai cũng kết nối ví BSC và tạo:

1. **Đợt raise token**: góp BNB lấy token mới, có soft cap, hard cap, cap mỗi ví. Thành công thì tự tạo pool PancakeSwap, thất bại thì hoàn tiền.
2. **Collection NFT**: mint có whitelist rồi mint công khai, sau đó mua bán lại trên marketplace của Sealpad.

Người tạo **tự chọn ví nào được whitelist**. "Seal" là con dấu: ví được đóng dấu mới được mua.

## Contract (`contracts/`, Hardhat, Solidity 0.8.26, OpenZeppelin 5)

| Contract | Vai trò |
|---|---|
| `SealLaunchFactory` | Tạo token + raise trong một giao dịch. Chia nguồn cung: bán, thanh khoản, phần của người tạo. Thu phí tạo và % phí nền tảng (tối đa 10%) |
| `SealToken` | ERC-20 cố định nguồn cung. Không mint thêm, không owner, không thuế, không pause |
| `SealRaise` | Một đợt raise. Whitelist Merkle theo ví (cap riêng từng ví) + cap công khai tuỳ chọn. Nhận vượt hard cap rồi chia theo tỉ lệ, hoàn phần dư. Sau khi đóng: ai cũng `finalize`, ai cũng `launch` |
| `SealCollectionFactory` | Tạo collection NFT trong một giao dịch. `isCollection` dùng cho marketplace |
| `SealCollection` | ERC-721 + ERC-2981 (royalty tối đa 10%). Hai pha: whitelist (allowance từng ví, giá riêng) và công khai (giới hạn mỗi ví). Metadata đổi được tới khi `freezeMetadata` |
| `SealMarket` | Đăng bán giá cố định cho collection của Sealpad. NFT ở trong ví người bán tới khi bán. Trả royalty, phí sàn (tối đa 5%), người bán |

### Luật quan trọng của raise

- **Whitelist:** lá Merkle chuẩn OpenZeppelin `StandardMerkleTree`, kiểu `['address', 'uint256']` = (ví, cap tính bằng wei). Người tạo đổi danh sách bằng `setRoot` tới lúc đóng; số đã góp vẫn giữ.
- **Vượt hard cap:** mỗi ví được giữ cùng một tỉ lệ khoản góp, phần còn lại hoàn khi `claim`. Token và tiền hoàn đều làm tròn xuống nên tổng không bao giờ vượt số dư.
- **Launch:** `liquidityBps` (≥ 50%) của số BNB giữ lại + `liquidityTokens` vào pool PancakeSwap, **LP bị đốt** (gửi tới `0x…dEaD`), phí nền tảng, phần còn lại cho người tạo. Ai cũng gọi được, nên người tạo không giữ tiền được.
- **Hoàn tiền 100%** khi không đạt soft cap, hoặc không launch trước `closesAt + launchWindow`.
- Pool đã có thanh khoản từ trước thì launch bị chặn (chống ép giá). Khi đó **ai cũng gọi `abort()`** để mở hoàn tiền ngay, không phải chờ hạn.
- **Giới hạn bảo vệ người góp:** soft cap tối thiểu 0.1 BNB, hạn launch tối đa 7 ngày sau khi đóng, người tạo giữ tối đa 25% nguồn cung (không xả được để rút cạn pool).
- **Người nhận từ chối BNB** (ví phí, người tạo) không chặn được launch: phần của họ nằm trong `pending`, tự rút bằng `withdraw()`.
- **Phí tối đa do người tạo đặt** (`maxFeeBps` trong tham số tạo): chủ nền tảng tăng phí ngay trước giao dịch tạo thì giao dịch bị từ chối.

### Luật của NFT

- Lá whitelist: (ví, số lượng được mint). Giá whitelist và giá công khai riêng. Pha, giá và metadata đổi được bởi người tạo cho tới khi đóng băng: web phải hiển thị rõ điều này cho người mua.
- Tiền mint giữ trong contract. `withdraw()` trả phần của người tạo, `withdrawFee()` trả phí nền tảng, tách riêng để bên này không chặn được bên kia. Không cho bỏ quyền owner (tiền sẽ bị đốt).
- Tối đa 50 NFT mỗi giao dịch mint.
- Marketplace: NFT đổi chủ thì tin đăng bán cũ hết hiệu lực, kể cả khi NFT quay về người bán (đếm `transferCount`). Người nhận từ chối BNB (người bán, royalty, phí) không chặn được giao dịch, phần của họ nằm trong `pending`.
- `tokenURI`: base kết thúc bằng `/` là thư mục (base + id), ngược lại mọi token dùng chung một file.

## Chain

| Mạng | Chain id | Router PancakeSwap V2 |
|---|---|---|
| Local Hardhat | 31337 | `MockRouter` (chỉ để test, không có pool thật) |
| BSC Testnet | 97 | `0xD99D1c33F9fC3444f8101754aBC46c52416550D1` |
| BSC Mainnet | 56 | `0x10ED43C718714eb63d5aA57B78B54704E256024E` |

Kiểm tra lại địa chỉ router trên tài liệu PancakeSwap trước khi deploy mainnet. EVM target `cancun` (BSC hỗ trợ từ hardfork Tycho).

## Lộ trình

- [x] **Giai đoạn 0, contract:** 6 contract, 25 test, script deploy (local / testnet / mainnet), đã qua một vòng review bảo mật (không có lỗi CRITICAL/HIGH, đã sửa 3 MEDIUM và các LOW quan trọng). **Vẫn cần audit chuyên nghiệp trước mainnet.**
- [x] **Giai đoạn 1, server** (Node + Express + SQLite + viem): đăng nhập bằng ví (SIWE), thông tin dự án, quản lý whitelist (CSV, Merkle, proof), indexer, admin nền tảng, rate limit. 16 test + smoke test đầu cuối trên chain local (`scripts/smoke-local.js`). Đã qua một vòng review bảo mật: sửa 1 lỗi HIGH (gửi tin nhắn đăng nhập có URI lạ làm sập server), 4 MEDIUM (proof tính sẵn lúc publish, cooldown khi lưu/publish whitelist, nonce gắn với cookie trình duyệt, lọc ký tự ẩn + CSP/HSTS) và các LOW.
- [x] **Giai đoạn 2, web** (React 19 + Vite + wagmi/viem, phong cách mực tàu): kết nối ví (mọi ví trình duyệt qua EIP-6963, WalletConnect khi có `VITE_WALLETCONNECT_PROJECT_ID`), khám phá, tạo raise, tạo collection, trang dự án (góp vốn / settle / launch / claim / hoàn tiền; mint / đăng bán / mua), trang quản lý (whitelist CSV → publish → `setRoot`, thông tin dự án, metadata NFT), trang admin. Đã chạy thử trọn các luồng trên trình duyệt với chain local.
- [x] **Giai đoạn 3a, BSC Testnet** (2026-12-07): deploy xong, smoke test thật (`scripts/smoke-testnet.js`): raise → whitelist → góp → settle → **launch vào PancakeSwap testnet thật** → claim; NFT mint → đăng bán → mua; server index đúng.
- [ ] **Giai đoạn 3b:** deploy server + web lên máy chủ có https, WalletConnect Project ID, trang điều khoản và rủi ro, **audit contract trước mainnet**.

### Địa chỉ BSC Testnet (chain 97)

| Contract | Địa chỉ |
|---|---|
| SealLaunchFactory | `0xCBf31d56B45E5196E73491Df03c05c5Ce80e8C28` |
| SealCollectionFactory | `0xb7CFa35F4f90Fc7464e797BcBDd3efa0a3289B6F` |
| SealMarket | `0x17972dc3A2A9a67BDb346C8733BA39bd0aE869fB` |

Owner và ví nhận phí: `0xD00E163908fd5572B2F2597f10eF0Bc764f37e12` (ví chỉ dùng cho testnet; key trong `contracts/.env.testnet`, không commit). Chi tiết trong `contracts/deployments/97.json`.

## Chạy contract

```bash
cd contracts
npm install
npx hardhat test
npx hardhat node                                      # chain local
npx hardhat run scripts/deploy.js --network localhost
DEPLOYER_KEY=0x... npx hardhat run scripts/deploy.js --network bscTestnet
```

## Server (`server/`)

| Route | Ai dùng | Việc |
|---|---|---|
| `GET /api/config` | mọi người | chain id, mạng, địa chỉ contract, có phải admin không |
| `GET /api/auth/nonce`, `POST /api/auth/verify`, `GET /api/auth/me`, `POST /api/auth/logout` | mọi người | đăng nhập bằng ví (ký tin nhắn EIP-4361, không tốn gas) |
| `GET /api/projects?kind=&q=&page=&mine=1` | mọi người | danh sách raise / collection (ẩn dự án bị admin ẩn) |
| `GET /api/projects/:address` | mọi người | thông tin + trạng thái on-chain + tình trạng whitelist (`inSync`) |
| `PUT /api/projects/:address/meta` | người quản lý | mô tả, ảnh, website, X, Telegram, Discord (chỉ https, ảnh cho phép ipfs) |
| `GET/PUT /api/projects/:address/whitelist` | người quản lý | danh sách nháp (CSV hoặc mảng; raise: BNB, collection: số NFT) |
| `POST /api/projects/:address/whitelist/publish` | người quản lý | dựng Merkle root; web gửi tiếp `setRoot(root)` từ ví người quản lý |
| `GET /api/projects/:address/proof/:wallet` | mọi người | ví có trong danh sách không, số lượng, proof, `inSync` |
| `GET /api/admin/projects`, `POST /api/admin/projects/:address`, `GET /api/admin/log` | admin | ẩn / xác minh dự án, nhật ký |

- Người quản lý = `creator()` của raise, hoặc `owner()` hiện tại của collection (đọc từ chain).
- Mọi phản hồi: `{ ok: true, data, meta? }` hoặc `{ ok: false, error: { code, message } }`.
- Ghi dữ liệu cần cookie phiên + header `x-csrf-token`, và chỉ nhận từ origin của site.

## Chạy cả hệ thống ở máy

```bash
cd contracts && npx hardhat node                                   # cửa sổ 1: chain local
cd contracts && npx hardhat run scripts/deploy.js --network localhost
cp .env.example .env && npm start                                  # cửa sổ 2: server :8787
node scripts/smoke-local.js                                        # chạy thử raise + NFT đầu cuối
```

## Web (`web/`)

```bash
npm run dev        # http://localhost:5180, /api chuyển sang server :8787
npm run build      # web/dist, server tự phục vụ khi có thư mục này
```

- Trạng thái mở / đóng / launch tính theo **thời gian của block**, không theo đồng hồ máy người dùng.
- Đọc contract không cần Multicall3 (chain local không có), qua react-query.
- Ảnh `ipfs://` đi qua gateway `VITE_IPFS_GATEWAY` (mặc định ipfs.io).
- NFT của một ví và tin đăng bán lấy từ **index của server** (`/api/projects/:address/nfts?owner=`, `/listings`), không quét log trên trình duyệt. Server đọc metadata NFT (tokenURI → JSON, chống SSRF: chỉ https/ipfs/data:, chặn IP nội bộ, không theo redirect, tối đa 256 KB, 8 giây) và giữ cache 24 giờ. Không có ảnh thì ô NFT hiện con dấu.
- `scripts/dev-wallet.js`: ví giả lập chuyển tiếp tới node Hardhat, chỉ để test trình duyệt trên chain local.
