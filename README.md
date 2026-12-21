# QRPad

A Solana launchpad where every coin's picture is a QR code of its own link. Launch on Raydium LaunchLab or pump.fun.

You name a coin, pick the little logo that sits in the middle and the colors, and the coin's picture is drawn as a round QR coin. Scanning it opens the coin's link on this site (`/q/<coin address>`), and from there to wherever the launcher chose: the coin's page here, pump.fun, DexScreener, GMGN, Jupiter, or any https link the launcher types in (a project site, a Linktree, a claim page). The coin's address is made in the launcher's browser before the launch, so the code can hold it, and then that same address is launched. Every holder also gets a QR coin of their own on the coin's page: it opens the coin with their wallet attached.

Things worth knowing:

- The code holds this site's own link, not the destination. The site owner can change where a coin's code opens afterwards (admin page), and each coin counts its scans. If the site's address ever goes away, printed codes stop working, so use a domain you will keep. `PUBLIC_URL` is written into every code.
- A custom link must be a plain https address on a real domain (no logins in the address, no IP addresses, no localhost). It works on devnet too. The coin page shows the site a code opens, so people can check before they trust it.
- Outside sites list mainnet coins only, and pump.fun only a coin launched there, so on devnet every code opens the coin's page here.
- The picture is small in wallets and trackers (often 40 px), where a QR code is only a pattern. People scan it from the coin's page, a post or a print.
- Anyone can put any address in a QR code, so every coin page shows where its code goes. Tell people to check before they send money.

## Run

    npm install
    npm run build    # bundles the browser side of the launch
    npm start        # http://localhost:3000
    npm test

Needs Node 20 or newer. With no coins yet, a practice coin with made-up holders is shown.

## Pages

| Address | What it shows |
|---|---|
| `/` | Coins, the launch form, creator fees and wallet search |
| `/c/<CA>` | The coin, every holder's QR coin, and yours (`?h=<wallet>` shows one wallet) |
| `/q/<CA>` | What a coin's QR code opens; counts the scan |
| `/admin` | Add, feature or remove coins; create and claim the LaunchLab platform |
| `/art/<CA>.svg` | A coin's QR coin |
| `/art/<CA>/<wallet>.svg` | One wallet's QR coin in that coin |

## Deploy on Railway

Attach a **volume** to the service (for example mounted at `/data`). Without one, coins and uploaded pictures are lost on every redeploy.

| Variable | Value |
|---|---|
| `ADMIN_TOKEN` | A long password for `/admin` |
| `PUBLIC_URL` | The site's address, e.g. `https://qrpad.example`. Written into each new coin's metadata, so set it before launching |
| `LAUNCH_CLUSTER` | `devnet` to test (the default), `mainnet` to go live |
| `DEVNET_RPC_URL` | A private devnet RPC |
| `RPC_URL` | A private mainnet RPC that can list token accounts (Helius does). Needed for mainnet |
| `DEVNET_PLATFORM_ID` | Your devnet platform, once created |
| `PLATFORM_ID` | Your mainnet platform, once created |

Optional: `PLATFORM_WALLET` (turns pump.fun on, see below), `PUMP_PLATFORM_BPS`, `TEAM_BUY=on` (see Team launch), `SITE_NAME`, `EXCLUDE_WALLETS` (comma separated, left out of holder lists), `BLOCKED_WORDS`, `LAUNCH=off`, `HOLDER_POLL_SECONDS`, `MAX_COINS`, `MAX_HOLDERS`, `MARKET=off`, `CLUSTER` (network assumed for coins added on `/admin`), `TOKEN_CA` with `TOKEN_NAME`, `TOKEN_SYMBOL` and `MIN_HOLD`.

## Team launch

With `TEAM_BUY=on`, `/admin` has a **Team launch** section: up to 3 wallets made in the browser buy right after a launch made there.

| Limit | Value |
|---|---|
| Wallets | 3 |
| Each wallet's buy, once per coin | 0.5 SOL |
| All team buys | 1.5 SOL |
| Creator's own first buy | 2 SOL |
| No team buy once the creator and team hold | 12% of supply |

The wallet addresses are registered with the site before they can be funded. Coin pages label them **Team**, show the creator and team share, and leave them out of the holder count. The labels need the volume. The limits are enforced by the page, not by the chain.

With **Buy with the team wallets** ticked (the default), a launch there does not start until the wallets are funded, and the buys run by themselves once the coin exists, retrying if the network turns one away. Launches from the public page never trigger them.

Keys stay in the browser: save the keys file before funding. On devnet they also survive a reload of the tab; on mainnet load the file again. Buys follow the launch in separate transactions, so others can buy in between. There is no same-slot (Jito) mode.

## Your LaunchLab platform

Without a platform of its own the site launches on Raydium's and earns no platform fee. On `/admin`, choose the network, connect the wallet that should own the platform and press **Create platform**, then put the address it shows in `PLATFORM_ID` (devnet: `DEVNET_PLATFORM_ID`). A wallet can own only one platform per network, so use one that has none. Set `PUBLIC_URL` first: the site's address and icon are stored with the platform.

## pump.fun

Set `PLATFORM_WALLET` and the launch form offers pump.fun beside Raydium LaunchLab. pump.fun has no platform fee, so each launch splits the coin's creator fees on-chain: the launcher keeps the rest and `PLATFORM_WALLET` gets `PUMP_PLATFORM_BPS` (default 100, which is 1% of the creator fees; at most 1000). Coins launched by `PLATFORM_WALLET` itself have no split. A wallet's first pump.fun launch builds an address lookup table, which takes an extra approval or two. The pump.fun code is taken from TechPad.

## Creator fees

Under **Launch a coin**, **Check my fees** shows what a creator has waiting and claims it. LaunchLab fees come from one vault for all of a wallet's LaunchLab coins (they exist only if the platform's creator fee is above 0%). A split pump.fun coin has its own vault, and **Pay out** sends each side its part. LaunchLab creators can also claim on the Portfolio page at raydium.io.


## Files

| File | What it does |
|---|---|
| `server.js` | Web server, coin list and admin |
| `client/qrart.js` | Draws the QR coins; bundled to `dist/art.mjs`, which the server and the pages share |
| `client/pump.js`, `client/guard-pump.js` | pump.fun launches and their checks |
| `client/team.js`, `public/team.js` | Team launch |
| `world/launchpad.js` | Launcher sign-in, hosted coin details, checking launches |
| `world/chain-holders.js` | Holders, read from Solana |
| `world/market.js` | Market caps |
| `client/` | Browser side of the launch and fee claims, bundled by `npm run build` |
| `public/` | The pages |

The server holds no keys and never signs or sends anything.
