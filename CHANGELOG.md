# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0](https://github.com/yldfi/maverick-v2-math/compare/v1.1.2...v2.0.0) (2026-12-01)


### ⚠ BREAKING CHANGES

* simulateSwapExactIn/simulateSwapExactOut take and return amounts in token units, converted with config.tokenAScale/tokenBScale (scale 1 for 18-decimal tokens). Callers that converted amounts themselves must stop, or results will be scaled twice. A tickLimit already behind the active tick now throws PoolCurrentTickBeyondSwapLimit, as the pool reverts, instead of returning an empty swap. tickDeltas are in the pool's 18-decimal units. Quotes, end prices and getMaxSwapExactIn results change to match the chain.

### Bug Fixes

* match the Maverick V2 pool exactly (swap math, token decimals, tick walk) ([#40](https://github.com/yldfi/maverick-v2-math/issues/40)) ([104b64a](https://github.com/yldfi/maverick-v2-math/commit/104b64a86d12328599a379b72bad00f9ba3f0b73))

## [1.1.2](https://github.com/yldfi/maverick-v2-math/compare/v1.1.1...v1.1.2) (2026-12-01)


### Bug Fixes

* decode RPC responses correctly, start swaps from the active tick, and reject unencodable arguments ([#37](https://github.com/yldfi/maverick-v2-math/issues/37)) ([5872439](https://github.com/yldfi/maverick-v2-math/commit/58724397ff347e8b99e88ab53fcd166f7687dad1))

## [1.1.1](https://github.com/yldfi/maverick-v2-math/compare/v1.1.0...v1.1.1) (2026-10-12)


### Bug Fixes

* **deps:** patch vulnerable dev tooling (Dependabot alerts) ([e0e6ab6](https://github.com/yldfi/maverick-v2-math/commit/e0e6ab6c36bd407f9dce5f163a2b318eebfae1fc))

## [1.1.0](https://github.com/yldfi/maverick-v2-math/compare/v1.0.0...v1.1.0) (2026-07-15)


### Features

* initial commit ([2d0a964](https://github.com/yldfi/maverick-v2-math/commit/2d0a9649cacd06834fef3f4558bc39cc3c832d21))


### Bug Fixes

* traverse empty tick gaps ([3dc6082](https://github.com/yldfi/maverick-v2-math/commit/3dc60822ae4fa8196940f6e6d0b57313e472bcbe))

## 1.0.0 (2026-06-16)

### Features

- **Maverick V2 swap math** (`@yldfi/maverick-v2-math`)
  - `computeSwapExactIn` / `computeSwapExactOut` matching on-chain `SwapMath`
  - Multi-tick simulation with `simulateSwapExactIn` / `simulateSwapExactOut`
  - Max-swap helpers `getMaxSwapExactIn` / `getMaxSwapExactOut`
  - Tick liquidity helpers `getTickL`, `tickSqrtPrice`, `getTickSqrtPriceAndL`
- **PoolLens utilities** (`poolLens`)
  - `getSwapQuote`, `getPriceInfo`, `getTickInfo`, `getActiveTickInfo`
  - `determineTickMode` from on-chain bin kinds
- **RPC utilities** (`@yldfi/maverick-v2-math/rpc`)
  - `fetchFullPoolState`, `fetchPoolSnapshot`, `fetchPoolConfig`
  - `fetchTickWithMode`, `fetchBin`
  - Inline Keccak-256 for selector / calldata encoding
- **Zero runtime dependencies** — pure TypeScript with native `BigInt`
- Dual CJS + ESM builds with TypeScript declarations

### Security

- No external runtime dependencies
- `pnpm audit` clean
