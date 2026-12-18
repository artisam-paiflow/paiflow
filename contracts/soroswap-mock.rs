//! Shared test support: a mock Soroswap router and pair for contract tests.
//! Test-only; included with `#[path]` by the swapper's unit tests, and meant
//! for the end-to-end tests (#1279). Never part of a release build.
#![allow(dead_code)]
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token, vec, Address,
    Env, Vec,
};

// ---------------------------------------------------------------------
// Mocks. The router reproduces the auth-relevant lines of Soroswap's
// `swap_exact_tokens_for_tokens` (`to.require_auth()`, the inclusive
// deadline check, `transfer(to -> pair)`), its constant-product output with
// the 0.3% fee, and its error codes (CombinedRouterError). It also answers
// `get_factory` / `get_pair` itself. The pair holds the reserves as token
// balances, like the real one.
// ---------------------------------------------------------------------

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RouterError {
    RouterDeadlineExpired = 503,
    RouterInsufficientOutputAmount = 507,
}

#[contracttype]
pub enum PairKey {
    Token0,
    Token1,
}

#[contract]
pub struct MockPair;

#[contractimpl]
impl MockPair {
    pub fn __constructor(env: Env, token_0: Address, token_1: Address) {
        env.storage().instance().set(&PairKey::Token0, &token_0);
        env.storage().instance().set(&PairKey::Token1, &token_1);
    }
    pub fn token_0(env: Env) -> Address {
        env.storage().instance().get(&PairKey::Token0).unwrap()
    }
    pub fn token_1(env: Env) -> Address {
        env.storage().instance().get(&PairKey::Token1).unwrap()
    }
    pub fn get_reserves(env: Env) -> (i128, i128) {
        let me = env.current_contract_address();
        let t0: Address = env.storage().instance().get(&PairKey::Token0).unwrap();
        let t1: Address = env.storage().instance().get(&PairKey::Token1).unwrap();
        (
            token::Client::new(&env, &t0).balance(&me),
            token::Client::new(&env, &t1).balance(&me),
        )
    }
    /// Test-only: the real pair pays out inside its own `swap`.
    pub fn pay_out(env: Env, token: Address, to: Address, amount: i128) {
        token::Client::new(&env, &token).transfer(&env.current_contract_address(), &to, &amount);
    }
}

#[contracttype]
pub enum RouterKey {
    Pair,
    Skew,
    Underdeliver,
    Shortchange,
}

#[contract]
pub struct MockRouter;

#[contractimpl]
impl MockRouter {
    pub fn __constructor(env: Env, pair: Address) {
        env.storage().instance().set(&RouterKey::Pair, &pair);
        env.storage().instance().set(&RouterKey::Skew, &0u64);
        env.storage()
            .instance()
            .set(&RouterKey::Underdeliver, &false);
        env.storage()
            .instance()
            .set(&RouterKey::Shortchange, &0i128);
    }
    /// Test-only: seconds added to the router's view of the clock.
    pub fn set_skew(env: Env, secs: u64) {
        env.storage().instance().set(&RouterKey::Skew, &secs);
    }
    /// Test-only: pay `amount_out_min - 1` and skip the router's own check.
    pub fn set_underdeliver(env: Env, on: bool) {
        env.storage().instance().set(&RouterKey::Underdeliver, &on);
    }
    /// Test-only: report the full output but pay `amount` less of it, to
    /// prove a caller trusts what arrived rather than what the router says.
    pub fn set_shortchange(env: Env, amount: i128) {
        env.storage()
            .instance()
            .set(&RouterKey::Shortchange, &amount);
    }
    pub fn get_factory(env: Env) -> Address {
        env.current_contract_address()
    }
    pub fn get_pair(env: Env, _token_a: Address, _token_b: Address) -> Address {
        env.storage().instance().get(&RouterKey::Pair).unwrap()
    }
    pub fn swap_exact_tokens_for_tokens(
        env: Env,
        amount_in: i128,
        amount_out_min: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Vec<i128> {
        to.require_auth();
        let skew: u64 = env.storage().instance().get(&RouterKey::Skew).unwrap();
        if env.ledger().timestamp() + skew >= deadline {
            panic_with_error!(&env, RouterError::RouterDeadlineExpired);
        }
        let pair_addr: Address = env.storage().instance().get(&RouterKey::Pair).unwrap();
        let pair = MockPairClient::new(&env, &pair_addr);
        let token_in = path.get(0).unwrap();
        let token_out = path.get(1).unwrap();
        let (r0, r1) = pair.get_reserves();
        let (reserve_in, reserve_out) = if pair.token_0() == token_in {
            (r0, r1)
        } else {
            (r1, r0)
        };
        // Soroswap library get_amount_out: 0.3% fee, constant product.
        let with_fee = amount_in * 997;
        let mut out = with_fee * reserve_out / (reserve_in * 1000 + with_fee);
        let underdeliver: bool = env
            .storage()
            .instance()
            .get(&RouterKey::Underdeliver)
            .unwrap();
        if underdeliver {
            out = amount_out_min - 1;
        } else if out < amount_out_min {
            panic_with_error!(&env, RouterError::RouterInsufficientOutputAmount);
        }
        let shortchange: i128 = env
            .storage()
            .instance()
            .get(&RouterKey::Shortchange)
            .unwrap();
        token::Client::new(&env, &token_in).transfer(&to, &pair_addr, &amount_in);
        pair.pay_out(&token_out, &to, &(out - shortchange));
        vec![&env, amount_in, out]
    }
}
