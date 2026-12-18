#![no_std]
#![allow(clippy::too_many_arguments)]
//! Swapper action: exchanges `asset_in` for `asset_out` through the Soroswap
//! router and forwards the whole output to exactly one downstream step.
//!
//! Instawards Phase 1, Deliverable 1. Scope of record:
//! `docs/design/2026-09-05-swapper-soroswap-integration.md`.
use soroban_sdk::auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation};
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error,
    symbol_short, token, vec, Address, Env, IntoVal, String, Symbol, Vec,
};

#[cfg(test)]
#[path = "../../../soroswap-mock.rs"]
mod soroswap_mock;

#[contracttype]
#[derive(Clone)]
pub struct WorkflowTarget {
    pub address: Address,
    pub data: String,
}

#[contracttype]
pub enum Key {
    Admin,
    AssetIn,
    AssetOut,
    SlippageBps,
    Router,
    DeadlineSecs,
    ParentNode,
    NextSteps,
    Version,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    Unauthorized = 2,
    InvalidAmount = 3,
    InsufficientOutput = 4,
    BadSlippage = 5,
    BadDeadline = 6,
    TooManyNextSteps = 7,
    NoNextStep = 8,
    Expired = 9,
}

const VERSION: u32 = 1;
const TOTAL_BPS: u32 = 10_000;
const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND_TO: u32 = 500_000;
// The protected path's quote expiry: at most this many ledgers ahead, the same
// cap as execution-v1 (`contracts/execution-v1.rs`, validate_context).
const MAX_QUOTE_LEDGERS: u32 = 720;

// Soroswap publishes no client crate (its contracts are cdylib-only), so the
// three interfaces the swapper needs are declared by hand. Signatures were
// checked against soroswap/core on 2026-09-06. The real functions return
// `Result<_, CombinedRouterError>`; declaring the unwrapped type is correct for
// a cross-contract call: on success the host converts the value, on failure
// the router's error propagates and this call traps with it.
#[contractclient(name = "SoroswapRouterClient")]
pub trait SoroswapRouter {
    fn get_factory(env: Env) -> Address;
    fn swap_exact_tokens_for_tokens(
        env: Env,
        amount_in: i128,
        amount_out_min: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Vec<i128>;
}

#[contractclient(name = "SoroswapFactoryClient")]
pub trait SoroswapFactory {
    fn get_pair(env: Env, token_a: Address, token_b: Address) -> Address;
}

#[contractclient(name = "SoroswapPairClient")]
pub trait SoroswapPair {
    fn get_reserves(env: Env) -> (i128, i128);
    fn token_0(env: Env) -> Address;
}

#[contract]
pub struct Swapper;

#[contractimpl]
impl Swapper {
    pub fn __constructor(
        env: Env,
        admin: Address,
        asset_in: Address,
        asset_out: Address,
        slippage_bps: u32,
        router: Address,
        deadline_secs: u64,
        parent: Address,
        next_steps: Vec<WorkflowTarget>,
    ) {
        if env.storage().instance().has(&Key::Admin) {
            panic_with_error!(&env, Error::AlreadyInitialized);
        }
        if slippage_bps > TOTAL_BPS {
            panic_with_error!(&env, Error::BadSlippage);
        }
        // The router rejects `ledger.timestamp() >= deadline`, so a zero
        // window can never pass.
        if deadline_secs == 0 {
            panic_with_error!(&env, Error::BadDeadline);
        }
        // The whole output goes to one step; splitting is the splitter's job.
        // Zero is rejected too: `do_swap` would still execute the trade and
        // then leave `asset_out` sitting here, and this contract has no way to
        // release it: no withdrawal function, and `admin` is stored but never read.
        if next_steps.len() > 1 {
            panic_with_error!(&env, Error::TooManyNextSteps);
        }
        if next_steps.is_empty() {
            panic_with_error!(&env, Error::NoNextStep);
        }
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::AssetIn, &asset_in);
        env.storage().instance().set(&Key::AssetOut, &asset_out);
        env.storage()
            .instance()
            .set(&Key::SlippageBps, &slippage_bps);
        env.storage().instance().set(&Key::Router, &router);
        env.storage()
            .instance()
            .set(&Key::DeadlineSecs, &deadline_secs);
        env.storage().instance().set(&Key::ParentNode, &parent);
        env.storage().instance().set(&Key::NextSteps, &next_steps);
        env.storage().instance().set(&Key::Version, &VERSION);
    }

    /// Called by the parent node (deposit trigger, splitter, timelock, ...)
    /// after it has transferred `amount` of `asset` to this contract.
    pub fn execute_step(env: Env, asset: Address, amount: i128) {
        bump_ttl(&env);
        let parent: Address = env.storage().instance().get(&Key::ParentNode).unwrap();
        parent.require_auth();
        do_swap(&env, &asset, amount);
    }

    /// Protected swap, called by the parent node (the deposit trigger's
    /// payer-signed `execute_swap_v1`) after it has transferred `amount` of
    /// `asset` to this contract. Swaps exactly `amount` with the payer-approved
    /// `min_out`, refuses an expired quote, and forwards exactly what the swap
    /// delivered to the next step.
    pub fn execute_step_protected(
        env: Env,
        asset: Address,
        amount: i128,
        asset_out: Address,
        min_out: i128,
        expires_at_ledger: u32,
    ) {
        bump_ttl(&env);
        let parent: Address = env.storage().instance().get(&Key::ParentNode).unwrap();
        parent.require_auth();
        let now = env.ledger().sequence();
        if expires_at_ledger <= now || expires_at_ledger - now > MAX_QUOTE_LEDGERS {
            panic_with_error!(&env, Error::Expired);
        }
        let stored_out: Address = env.storage().instance().get(&Key::AssetOut).unwrap();
        if asset_out != stored_out {
            panic_with_error!(&env, Error::Unauthorized);
        }
        if min_out <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        do_protected_swap(&env, &asset, amount, &asset_out, min_out);
    }

    /// Called by receive_and_forward triggers (webhook, oracle, subscription).
    /// Funds are expected to already be held by this contract.
    //
    // Kept as a plain comment, not a doc comment: `#[contractimpl]` embeds doc
    // strings in the contract spec, so editing one changes the WASM hash.
    //
    // `from` is whoever calls, so this is permissionless: any account can
    // authorize as itself and swap `asset_in` sitting idle here. That is
    // output can only reach the stored `next_steps[0]`. Unlike standard Pay
    // and Split, this path deliberately does not require the stored parent.
    // Fixed destinations do not prevent a caller choosing the timing or
    // amount of an idle-balance swap. Normal trigger execution transfers and
    // invokes in one transaction; unsolicited transfers can still leave an
    // idle balance. See docs/soroban-smart-contracts.md section 4.1.1.
    pub fn receive_and_forward(
        env: Env,
        from: Address,
        asset: Address,
        amount: i128,
        _next_steps: Vec<WorkflowTarget>,
    ) {
        bump_ttl(&env);
        from.require_auth();
        do_swap(&env, &asset, amount);
    }

    pub fn asset_in(env: Env) -> Address {
        env.storage().instance().get(&Key::AssetIn).unwrap()
    }

    pub fn asset_out(env: Env) -> Address {
        env.storage().instance().get(&Key::AssetOut).unwrap()
    }

    pub fn slippage_bps(env: Env) -> u32 {
        env.storage().instance().get(&Key::SlippageBps).unwrap()
    }

    pub fn router(env: Env) -> Address {
        env.storage().instance().get(&Key::Router).unwrap()
    }

    pub fn deadline_secs(env: Env) -> u64 {
        env.storage().instance().get(&Key::DeadlineSecs).unwrap()
    }

    pub fn next_steps(env: Env) -> Vec<WorkflowTarget> {
        env.storage().instance().get(&Key::NextSteps).unwrap()
    }
}

fn do_swap(env: &Env, asset: &Address, amount: i128) {
    let asset_in: Address = env.storage().instance().get(&Key::AssetIn).unwrap();
    if *asset != asset_in {
        panic_with_error!(env, Error::Unauthorized);
    }
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
    let asset_out: Address = env.storage().instance().get(&Key::AssetOut).unwrap();
    let slippage_bps: u32 = env.storage().instance().get(&Key::SlippageBps).unwrap();
    let router_addr: Address = env.storage().instance().get(&Key::Router).unwrap();
    let deadline_secs: u64 = env.storage().instance().get(&Key::DeadlineSecs).unwrap();
    let next_steps: Vec<WorkflowTarget> = env.storage().instance().get(&Key::NextSteps).unwrap();

    let me = env.current_contract_address();
    let router = SoroswapRouterClient::new(env, &router_addr);
    let factory = SoroswapFactoryClient::new(env, &router.get_factory());
    let pair_addr = factory.get_pair(&asset_in, &asset_out);
    let pair = SoroswapPairClient::new(env, &pair_addr);

    // The minimum output is the pool's spot price less `slippage_bps`, so the
    // bound covers the pool fee plus price impact. It must not be derived from
    // the router's own quote in this transaction: the router computes its
    // actual output with that same call on the same reserves, so such a check
    // could never fail.
    //
    // The limit of that: these reserves are the same pool state the router
    // swaps against, so the bound caps the 0.3% fee plus *this* swap's price
    // impact. It cannot detect a pool whose reserves were already pushed
    // off-market before this transaction, because the spot price moves with
    // them.
    let (reserve_0, reserve_1) = pair.get_reserves();
    let (reserve_in, reserve_out) = if pair.token_0() == asset_in {
        (reserve_0, reserve_1)
    } else {
        (reserve_1, reserve_0)
    };
    if reserve_in <= 0 || reserve_out <= 0 {
        panic_with_error!(env, Error::InsufficientOutput);
    }
    let spot_out = amount
        .checked_mul(reserve_out)
        .and_then(|v| v.checked_div(reserve_in))
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidAmount));
    let amount_out_min = spot_out
        .checked_mul((TOTAL_BPS - slippage_bps) as i128)
        .and_then(|v| v.checked_div(TOTAL_BPS as i128))
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidAmount));

    // The router calls `to.require_auth()` (satisfied because this contract is
    // the invoker) and then, one frame deeper, `asset_in.transfer(to, pair,
    // amount_in)`. Invoker auth does not reach that nested call, so it is
    // pre-authorized here. The entry must name the exact pair and amount.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: asset_in.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (me.clone(), pair_addr.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);

    let path = vec![env, asset_in.clone(), asset_out.clone()];
    let deadline = env
        .ledger()
        .timestamp()
        .checked_add(deadline_secs)
        .unwrap_or_else(|| panic_with_error!(env, Error::BadDeadline));
    let amounts =
        router.swap_exact_tokens_for_tokens(&amount, &amount_out_min, &path, &me, &deadline);

    // The router already enforced `amount_out_min`; this is the swapper's own
    // backstop so the guarantee is verifiable here and survives a router change.
    let amount_out = amounts.last().unwrap_or(0);
    if amount_out <= 0 || amount_out < amount_out_min {
        panic_with_error!(env, Error::InsufficientOutput);
    }

    // The constructor guarantees exactly one, so this never falls through.
    // Kept as `if let` rather than an `unwrap` so a stored empty vec could only
    // ever strand the output, not trap after the swap has already moved funds.
    if let Some(step) = next_steps.first() {
        token::Client::new(env, &asset_out).transfer(&me, &step.address, &amount_out);
        invoke_execute_step(env, &step.address, &asset_out, &amount_out);
    }

    #[allow(deprecated)]
    env.events().publish(
        (symbol_short!("swap"), asset_in, asset_out),
        (amount, amount_out),
    );
}

/// The protected path's swap. Kept separate from `do_swap`, which serves the
/// existing entry points unchanged. The minimum is only the payer's `min_out`
/// (no slippage floor), and the backstop measures the increase in this
/// contract's `asset_out` balance, not the router's reported output, so the
/// guarantee rests on tokens actually received and idle `asset_out` already
/// held here never counts or moves.
fn do_protected_swap(env: &Env, asset: &Address, amount: i128, asset_out: &Address, min_out: i128) {
    let asset_in: Address = env.storage().instance().get(&Key::AssetIn).unwrap();
    if *asset != asset_in {
        panic_with_error!(env, Error::Unauthorized);
    }
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
    let router_addr: Address = env.storage().instance().get(&Key::Router).unwrap();
    let deadline_secs: u64 = env.storage().instance().get(&Key::DeadlineSecs).unwrap();
    let next_steps: Vec<WorkflowTarget> = env.storage().instance().get(&Key::NextSteps).unwrap();

    let me = env.current_contract_address();
    let router = SoroswapRouterClient::new(env, &router_addr);
    let factory = SoroswapFactoryClient::new(env, &router.get_factory());
    let pair_addr = factory.get_pair(&asset_in, asset_out);
    let out_token = token::Client::new(env, asset_out);
    // Read before the pre-authorization below, which covers only the next
    // contract call: the router's swap.
    let before = out_token.balance(&me);

    // Same pre-authorization as `do_swap`: the router's nested
    // `asset_in.transfer(me -> pair, amount)` needs this contract's auth.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: asset_in.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (me.clone(), pair_addr.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);

    let path = vec![env, asset_in.clone(), asset_out.clone()];
    let deadline = env
        .ledger()
        .timestamp()
        .checked_add(deadline_secs)
        .unwrap_or_else(|| panic_with_error!(env, Error::BadDeadline));
    router.swap_exact_tokens_for_tokens(&amount, &min_out, &path, &me, &deadline);
    let received = out_token
        .balance(&me)
        .checked_sub(before)
        .unwrap_or_else(|| panic_with_error!(env, Error::InvalidAmount));
    if received < min_out {
        panic_with_error!(env, Error::InsufficientOutput);
    }

    if let Some(step) = next_steps.first() {
        out_token.transfer(&me, &step.address, &received);
        invoke_execute_step(env, &step.address, asset_out, &received);
    }

    #[allow(deprecated)]
    env.events().publish(
        (symbol_short!("swap"), asset_in, asset_out.clone()),
        (amount, received),
    );
}

fn bump_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn invoke_execute_step(env: &Env, target: &Address, asset: &Address, amount: &i128) {
    let func = Symbol::new(env, "execute_step");
    env.invoke_contract::<()>(
        target,
        &func,
        vec![env, asset.into_val(env), amount.into_val(env)],
    );
}

#[cfg(test)]
mod test {
    use super::*;
    use crate::soroswap_mock::{MockPair, MockRouter, MockRouterClient};
    use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};
    use soroban_sdk::{contract, contractimpl, token, vec, Env};

    /// Stands in for the deposit trigger: holds funds, hands them to the
    /// swapper, then invokes it. Being the invoker satisfies
    /// `parent.require_auth()` exactly as the real trigger does.
    #[contract]
    pub struct MockParent;

    #[contractimpl]
    impl MockParent {
        pub fn __constructor(_env: Env) {}
        pub fn run(env: Env, swapper: Address, asset: Address, amount: i128) {
            token::Client::new(&env, &asset).transfer(
                &env.current_contract_address(),
                &swapper,
                &amount,
            );
            env.invoke_contract::<()>(
                &swapper,
                &Symbol::new(&env, "execute_step"),
                vec![&env, asset.into_val(&env), amount.into_val(&env)],
            );
        }
        /// Transfers `amount` to the swapper and calls its protected entry point.
        pub fn run_protected(
            env: Env,
            swapper: Address,
            asset: Address,
            amount: i128,
            asset_out: Address,
            min_out: i128,
            expires_at_ledger: u32,
        ) {
            token::Client::new(&env, &asset).transfer(
                &env.current_contract_address(),
                &swapper,
                &amount,
            );
            env.invoke_contract::<()>(
                &swapper,
                &Symbol::new(&env, "execute_step_protected"),
                vec![
                    &env,
                    asset.into_val(&env),
                    amount.into_val(&env),
                    asset_out.into_val(&env),
                    min_out.into_val(&env),
                    expires_at_ledger.into_val(&env),
                ],
            );
        }
        pub fn run_rf(env: Env, swapper: Address, asset: Address, amount: i128) {
            let none = Vec::<WorkflowTarget>::new(&env);
            Self::run_rf_to(env, swapper, asset, amount, none);
        }
        /// Same as `run_rf` but passes a caller-chosen `next_steps`, which the
        /// swapper must ignore in favour of the one it was constructed with.
        pub fn run_rf_to(
            env: Env,
            swapper: Address,
            asset: Address,
            amount: i128,
            next_steps: Vec<WorkflowTarget>,
        ) {
            token::Client::new(&env, &asset).transfer(
                &env.current_contract_address(),
                &swapper,
                &amount,
            );
            env.invoke_contract::<()>(
                &swapper,
                &Symbol::new(&env, "receive_and_forward"),
                vec![
                    &env,
                    env.current_contract_address().into_val(&env),
                    asset.into_val(&env),
                    amount.into_val(&env),
                    next_steps.into_val(&env),
                ],
            );
        }
    }

    #[contract]
    pub struct Dummy;

    #[contractimpl]
    impl Dummy {
        pub fn __constructor(_env: Env) {}
        pub fn execute_step(_env: Env, _asset: Address, _amount: i128) {}
    }

    struct World {
        env: Env,
        tok_in: token::TokenClient<'static>,
        tok_out: token::TokenClient<'static>,
        router: Address,
        pair: Address,
        parent: Address,
        next: Address,
    }

    /// Auth is NOT mocked globally: the point of these tests is that the
    /// swapper's `authorize_as_current_contract` entry is what lets the
    /// router's nested transfer through. Only SAC minting is mocked, per call.
    /// `in_is_token_0` controls which side of the pair `asset_in` sits on.
    fn world(reserve_in: i128, reserve_out: i128, in_is_token_0: bool) -> World {
        let env = Env::default();
        env.ledger().set_timestamp(1_800_000_000);
        let admin = Address::generate(&env);
        let asset_in = env.register_stellar_asset_contract_v2(admin.clone());
        let asset_out = env.register_stellar_asset_contract_v2(admin.clone());
        let pair = if in_is_token_0 {
            env.register(MockPair, (asset_in.address(), asset_out.address()))
        } else {
            env.register(MockPair, (asset_out.address(), asset_in.address()))
        };
        let router = env.register(MockRouter, (pair.clone(),));
        let parent = env.register(MockParent, ());
        let next = env.register(Dummy, ());

        let sac_in = token::StellarAssetClient::new(&env, &asset_in.address());
        let sac_out = token::StellarAssetClient::new(&env, &asset_out.address());
        sac_in.mock_all_auths().mint(&pair, &reserve_in);
        sac_out.mock_all_auths().mint(&pair, &reserve_out);
        sac_in.mock_all_auths().mint(&parent, &10_000_000_000_000);

        let env2 = env.clone();
        World {
            tok_in: token::TokenClient::new(&env2, &asset_in.address()),
            tok_out: token::TokenClient::new(&env2, &asset_out.address()),
            env,
            router,
            pair,
            parent,
            next,
        }
    }

    fn deploy(w: &World, slippage_bps: u32, deadline_secs: u64, with_next: bool) -> Address {
        let next_steps = if with_next {
            vec![
                &w.env,
                WorkflowTarget {
                    address: w.next.clone(),
                    data: String::from_str(&w.env, ""),
                },
            ]
        } else {
            Vec::<WorkflowTarget>::new(&w.env)
        };
        w.env.register(
            Swapper,
            (
                Address::generate(&w.env),
                w.tok_in.address.clone(),
                w.tok_out.address.clone(),
                slippage_bps,
                w.router.clone(),
                deadline_secs,
                w.parent.clone(),
                next_steps,
            ),
        )
    }

    const XLM: i128 = 10_000_000; // 1 unit in stroops

    #[test]
    fn happy_path_swaps_and_forwards_to_the_single_next_step() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &(10 * XLM));

        // out = 10 * 0.997 * 100000 / (100000 + 9.97) ≈ 9.969 units
        let out = w.tok_out.balance(&w.next);
        assert!(out > 99_600_000 && out < 99_700_000, "out = {out}");
        assert_eq!(w.tok_in.balance(&swapper), 0);
        assert_eq!(w.tok_out.balance(&swapper), 0);
        assert_eq!(w.tok_in.balance(&w.pair), 100_000 * XLM + 10 * XLM);
        assert_eq!(w.tok_out.balance(&w.pair), 100_000 * XLM - out);
        let client = SwapperClient::new(&w.env, &swapper);
        assert_eq!(client.slippage_bps(), 100);
        assert_eq!(client.deadline_secs(), 300);
    }

    #[test]
    fn receive_and_forward_path_swaps_too() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        MockParentClient::new(&w.env, &w.parent).run_rf(&swapper, &w.tok_in.address, &(10 * XLM));
        assert!(w.tok_out.balance(&w.next) > 99_600_000);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #8)")]
    fn without_a_next_step_construction_is_rejected() {
        // Constructing with no next step used to succeed, and the swap then
        // ran to completion and left `asset_out` in a contract with no
        // withdrawal path. Rejected here so the funds never arrive.
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        deploy(&w, 100, 300, false);
    }

    #[test]
    fn reserves_are_oriented_by_token_0_when_asset_in_is_token_1() {
        // reserve_in > reserve_out: only the correct orientation yields a
        // minimum the 0.3% fee can clear. Reversed, the minimum would be ~4x
        // the real output and the router would reject.
        let w = world(200_000 * XLM, 100_000 * XLM, false);
        let swapper = deploy(&w, 100, 300, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &(10 * XLM));
        let out = w.tok_out.balance(&w.next);
        assert!(out > 49_800_000 && out < 50_000_000, "out = {out}");
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #507)")]
    fn zero_slippage_reverts_on_the_pool_fee_alone() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 0, 300, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &(10 * XLM));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #507)")]
    fn large_trade_reverts_on_price_impact() {
        let w = world(1_000 * XLM, 1_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &(500 * XLM));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #4)")]
    fn router_under_delivery_is_caught_by_the_swapper_backstop() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        MockRouterClient::new(&w.env, &w.router).set_underdeliver(&true);
        let swapper = deploy(&w, 100, 300, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &(10 * XLM));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #4)")]
    fn zero_output_is_rejected() {
        // 1 stroop against a pool where out is worth far more than in.
        let w = world(1_000_000 * XLM, XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &1);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #503)")]
    fn deadline_expiry_is_the_routers_inclusive_check() {
        // Only reachable with a skewed clock: on-chain the deadline is computed
        // in the same transaction the router checks it in.
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        MockRouterClient::new(&w.env, &w.router).set_skew(&5);
        let swapper = deploy(&w, 100, 1, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &(10 * XLM));
    }

    #[test]
    fn unauthenticated_caller_cannot_execute_step() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        w.tok_in
            .mock_all_auths()
            .transfer(&w.parent, &swapper, &(10 * XLM));
        let client = SwapperClient::new(&w.env, &swapper);
        assert!(client
            .try_execute_step(&w.tok_in.address, &(10 * XLM))
            .is_err());
        assert_eq!(w.tok_in.balance(&swapper), 10 * XLM, "nothing moved");
    }

    #[test]
    fn receive_and_forward_requires_the_callers_auth() {
        // `from.require_auth()` is the only gate on this entry point: with no
        // auth mocked for `from`, the call must fail before do_swap runs, and
        // the asset_in it would have traded stays put.
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        w.tok_in
            .mock_all_auths()
            .transfer(&w.parent, &swapper, &(10 * XLM));
        let stranger = Address::generate(&w.env);
        let client = SwapperClient::new(&w.env, &swapper);
        assert!(client
            .try_receive_and_forward(
                &stranger,
                &w.tok_in.address,
                &(10 * XLM),
                &Vec::<WorkflowTarget>::new(&w.env),
            )
            .is_err());
        assert_eq!(w.tok_in.balance(&swapper), 10 * XLM, "nothing moved");
        assert_eq!(w.tok_out.balance(&w.next), 0);
    }

    #[test]
    fn receive_and_forward_ignores_caller_supplied_next_steps() {
        // The output destination is the stored next step, never the argument:
        // an authenticated caller naming a different contract still sees the
        // swap land on the one the pipeline was deployed with.
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        let decoy = w.env.register(Dummy, ());
        let forged = vec![
            &w.env,
            WorkflowTarget {
                address: decoy.clone(),
                data: String::from_str(&w.env, ""),
            },
        ];
        MockParentClient::new(&w.env, &w.parent).run_rf_to(
            &swapper,
            &w.tok_in.address,
            &(10 * XLM),
            &forged,
        );
        assert!(
            w.tok_out.balance(&w.next) > 99_600_000,
            "stored next step paid"
        );
        assert_eq!(w.tok_out.balance(&decoy), 0, "forged next step got nothing");
        assert_eq!(w.tok_out.balance(&swapper), 0);
    }

    #[test]
    fn authenticated_stranger_can_swap_idle_funds_only_to_stored_destination() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        w.tok_in
            .mock_all_auths()
            .transfer(&w.parent, &swapper, &(10 * XLM));
        let stranger = Address::generate(&w.env);
        let forged = vec![
            &w.env,
            WorkflowTarget {
                address: stranger.clone(),
                data: String::from_str(&w.env, ""),
            },
        ];
        w.env.mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &swapper,
                fn_name: "receive_and_forward",
                args: (&stranger, &w.tok_in.address, 5 * XLM, &forged).into_val(&w.env),
                sub_invokes: &[],
            },
        }]);
        SwapperClient::new(&w.env, &swapper).receive_and_forward(
            &stranger,
            &w.tok_in.address,
            &(5 * XLM),
            &forged,
        );
        assert_eq!(w.env.auths()[0].0, stranger);
        assert_eq!(w.tok_in.balance(&swapper), 5 * XLM);
        assert_eq!(w.tok_out.balance(&stranger), 0);
        assert!(w.tok_out.balance(&w.next) > 0);
        assert_eq!(w.tok_out.balance(&swapper), 0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #2)")]
    fn wrong_asset_is_rejected() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        let sac_out = token::StellarAssetClient::new(&w.env, &w.tok_out.address);
        sac_out.mock_all_auths().mint(&w.parent, &(10 * XLM));
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_out.address, &(10 * XLM));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3)")]
    fn non_positive_amount_is_rejected() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let swapper = deploy(&w, 100, 300, true);
        MockParentClient::new(&w.env, &w.parent).run(&swapper, &w.tok_in.address, &0);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #7)")]
    fn more_than_one_next_step_is_rejected_at_construction() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        let step = WorkflowTarget {
            address: w.next.clone(),
            data: String::from_str(&w.env, ""),
        };
        w.env.register(
            Swapper,
            (
                Address::generate(&w.env),
                w.tok_in.address.clone(),
                w.tok_out.address.clone(),
                100u32,
                w.router.clone(),
                300u64,
                w.parent.clone(),
                vec![&w.env, step.clone(), step],
            ),
        );
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #5)")]
    fn slippage_above_100_percent_is_rejected_at_construction() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        deploy(&w, 10_001, 300, true);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #6)")]
    fn zero_deadline_is_rejected_at_construction() {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        deploy(&w, 100, 0, true);
    }

    // ---------------------------------------------------------------------
    // Protected path: execute_step_protected (Sprint 2 D1, #1277).
    // ---------------------------------------------------------------------

    const SEQ: u32 = 1_000;

    /// Soroswap's constant-product output with the 0.3% fee, as the mock router.
    fn quote(reserve_in: i128, reserve_out: i128, amount: i128) -> i128 {
        amount * 997 * reserve_out / (reserve_in * 1000 + amount * 997)
    }

    fn pworld() -> (World, Address) {
        let w = world(100_000 * XLM, 100_000 * XLM, true);
        w.env.ledger().set_sequence_number(SEQ);
        let swapper = deploy(&w, 100, 300, true);
        (w, swapper)
    }

    fn contract_err(code: u32) -> Option<Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
        Some(Ok(soroban_sdk::Error::from_contract_error(code)))
    }

    fn try_protected(
        w: &World,
        parent: &Address,
        swapper: &Address,
        amount: i128,
        min_out: i128,
        expires: u32,
    ) -> Option<Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
        MockParentClient::new(&w.env, parent)
            .try_run_protected(
                swapper,
                &w.tok_in.address,
                &amount,
                &w.tok_out.address,
                &min_out,
                &expires,
            )
            .err()
    }

    /// Balances that must not move when a protected call is rejected.
    fn snapshot(w: &World, swapper: &Address) -> [i128; 5] {
        [
            w.tok_in.balance(&w.parent),
            w.tok_in.balance(swapper),
            w.tok_out.balance(swapper),
            w.tok_out.balance(&w.next),
            w.tok_out.balance(&w.pair),
        ]
    }

    #[test]
    fn protected_swap_forwards_exactly_the_delivered_output() {
        let (w, swapper) = pworld();
        let out = quote(100_000 * XLM, 100_000 * XLM, 10 * XLM);
        let parent_before = w.tok_in.balance(&w.parent);
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 10 * XLM, out - 1_000, SEQ + 12),
            None
        );
        assert_eq!(w.tok_out.balance(&w.next), out);
        assert_eq!(w.tok_in.balance(&w.parent), parent_before - 10 * XLM);
        assert_eq!(w.tok_in.balance(&swapper), 0);
        assert_eq!(w.tok_out.balance(&swapper), 0);
        assert_eq!(w.tok_out.balance(&w.pair), 100_000 * XLM - out);
    }

    #[test]
    fn output_exactly_at_min_out_is_accepted() {
        let (w, swapper) = pworld();
        let out = quote(100_000 * XLM, 100_000 * XLM, 10 * XLM);
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 10 * XLM, out, SEQ + 12),
            None
        );
        assert_eq!(w.tok_out.balance(&w.next), out);
    }

    #[test]
    fn min_out_above_the_output_is_rejected_by_the_router_and_nothing_moves() {
        let (w, swapper) = pworld();
        let out = quote(100_000 * XLM, 100_000 * XLM, 10 * XLM);
        let before = snapshot(&w, &swapper);
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 10 * XLM, out + 1, SEQ + 12),
            contract_err(507)
        );
        assert_eq!(snapshot(&w, &swapper), before);
    }

    #[test]
    fn delivery_one_below_min_out_is_caught_by_the_balance_backstop() {
        // The router reports `out` (passing its own check against min_out = out)
        // but delivers out - 1: only the swapper's balance-increase check sees it.
        let (w, swapper) = pworld();
        MockRouterClient::new(&w.env, &w.router).set_shortchange(&1);
        let out = quote(100_000 * XLM, 100_000 * XLM, 10 * XLM);
        let before = snapshot(&w, &swapper);
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 10 * XLM, out, SEQ + 12),
            contract_err(4)
        );
        assert_eq!(snapshot(&w, &swapper), before);
    }

    #[test]
    fn idle_asset_out_never_counts_toward_min_out() {
        // 3 units of asset_out already sit in the swapper. A short delivery
        // would clear min_out if the swapper trusted its total balance.
        let (w, swapper) = pworld();
        token::StellarAssetClient::new(&w.env, &w.tok_out.address)
            .mock_all_auths()
            .mint(&swapper, &(3 * XLM));
        MockRouterClient::new(&w.env, &w.router).set_shortchange(&1);
        let out = quote(100_000 * XLM, 100_000 * XLM, 10 * XLM);
        let before = snapshot(&w, &swapper);
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 10 * XLM, out, SEQ + 12),
            contract_err(4)
        );
        assert_eq!(snapshot(&w, &swapper), before);
    }

    #[test]
    fn idle_funds_are_neither_swapped_nor_forwarded() {
        let (w, swapper) = pworld();
        token::StellarAssetClient::new(&w.env, &w.tok_in.address)
            .mock_all_auths()
            .mint(&swapper, &(5 * XLM));
        token::StellarAssetClient::new(&w.env, &w.tok_out.address)
            .mock_all_auths()
            .mint(&swapper, &(3 * XLM));
        let out = quote(100_000 * XLM, 100_000 * XLM, 10 * XLM);
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 10 * XLM, out, SEQ + 12),
            None
        );
        assert_eq!(w.tok_out.balance(&w.next), out, "only this swap's output");
        assert_eq!(
            w.tok_in.balance(&swapper),
            5 * XLM,
            "idle asset_in untouched"
        );
        assert_eq!(
            w.tok_out.balance(&swapper),
            3 * XLM,
            "idle asset_out untouched"
        );
    }

    #[test]
    fn expiry_boundaries() {
        let (w, swapper) = pworld();
        let out = quote(100_000 * XLM, 100_000 * XLM, 10 * XLM);
        let before = snapshot(&w, &swapper);
        for expires in [SEQ - 1, SEQ, SEQ + MAX_QUOTE_LEDGERS + 1] {
            assert_eq!(
                try_protected(&w, &w.parent, &swapper, 10 * XLM, out / 2, expires),
                contract_err(9),
                "expires_at_ledger = {expires}"
            );
        }
        assert_eq!(snapshot(&w, &swapper), before);
        for expires in [SEQ + 1, SEQ + MAX_QUOTE_LEDGERS] {
            assert_eq!(
                try_protected(&w, &w.parent, &swapper, 10 * XLM, out / 2, expires),
                None,
                "expires_at_ledger = {expires}"
            );
        }
    }

    #[test]
    fn failed_swap_propagates_the_router_error_and_nothing_moves() {
        let (w, swapper) = pworld();
        MockRouterClient::new(&w.env, &w.router).set_skew(&301);
        let before = snapshot(&w, &swapper);
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 10 * XLM, 1, SEQ + 12),
            contract_err(503)
        );
        assert_eq!(snapshot(&w, &swapper), before);
    }

    #[test]
    fn only_the_stored_parent_can_call_the_protected_path() {
        let (w, swapper) = pworld();
        // Another flow's trigger (a second parent, funded) is refused.
        let foreign = w.env.register(MockParent, ());
        token::StellarAssetClient::new(&w.env, &w.tok_in.address)
            .mock_all_auths()
            .mint(&foreign, &(10 * XLM));
        let before = snapshot(&w, &swapper);
        assert!(try_protected(&w, &foreign, &swapper, 10 * XLM, 1, SEQ + 12).is_some());
        assert_eq!(snapshot(&w, &swapper), before);
        assert_eq!(w.tok_in.balance(&foreign), 10 * XLM);
        // A direct call with no parent authorization is refused too, even with
        // funds already sitting in the swapper.
        w.tok_in
            .mock_all_auths()
            .transfer(&w.parent, &swapper, &(10 * XLM));
        let client = SwapperClient::new(&w.env, &swapper);
        assert!(client
            .try_execute_step_protected(
                &w.tok_in.address,
                &(10 * XLM),
                &w.tok_out.address,
                &1,
                &(SEQ + 12)
            )
            .is_err());
        assert_eq!(w.tok_in.balance(&swapper), 10 * XLM, "nothing moved");
        assert_eq!(w.tok_out.balance(&w.next), 0);
    }

    #[test]
    fn wrong_tokens_and_non_positive_amounts_are_rejected() {
        let (w, swapper) = pworld();
        let before = snapshot(&w, &swapper);
        let other = w
            .env
            .register_stellar_asset_contract_v2(Address::generate(&w.env))
            .address();
        let parent = MockParentClient::new(&w.env, &w.parent);
        // asset_out differs from the stored asset_out
        assert_eq!(
            parent
                .try_run_protected(
                    &swapper,
                    &w.tok_in.address,
                    &(10 * XLM),
                    &other,
                    &1,
                    &(SEQ + 12)
                )
                .err(),
            contract_err(2)
        );
        // min_out <= 0
        for min_out in [0, -1] {
            assert_eq!(
                try_protected(&w, &w.parent, &swapper, 10 * XLM, min_out, SEQ + 12),
                contract_err(3)
            );
        }
        assert_eq!(snapshot(&w, &swapper), before);
        // asset (input) differs from the stored asset_in: funds of the other
        // token reach the swapper only to be refused, so the call reverts.
        token::StellarAssetClient::new(&w.env, &other)
            .mock_all_auths()
            .mint(&w.parent, &(10 * XLM));
        assert_eq!(
            parent
                .try_run_protected(
                    &swapper,
                    &other,
                    &(10 * XLM),
                    &w.tok_out.address,
                    &1,
                    &(SEQ + 12)
                )
                .err(),
            contract_err(2)
        );
        // amount <= 0 never reaches the router: the parent's transfer of 0 is
        // allowed by the token, and the swapper refuses it.
        assert_eq!(
            try_protected(&w, &w.parent, &swapper, 0, 1, SEQ + 12),
            contract_err(3)
        );
        assert_eq!(snapshot(&w, &swapper), before);
    }
}
