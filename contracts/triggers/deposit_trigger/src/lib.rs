#![no_std]
// The explicit execute_v2 ABI has eight wire arguments, including the bound route.
#![cfg_attr(feature = "conditional-v2", allow(clippy::too_many_arguments))]
#[cfg(feature = "conditional-v2")]
#[path = "../../../conditional-v2.rs"]
pub mod conditional_v2;
#[path = "../../../execution-v1.rs"]
pub mod execution_v1;
use execution_v1::{
    Binding, Capabilities, ExecutionContext, ExecutionError, MutationContext, NodeInput,
    NodeMutation, PolicyKey, RootConfig, RootState,
};
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, symbol_short, token,
    vec, Address, BytesN, Env, IntoVal, String, TryFromVal, Val, Vec,
};

// Conditional v2 is compiled in only with the `conditional-v2` feature. The
// standard build, registered in the legacy DEPOSIT_TRIGGER slot, leaves it out
// (the slot refuses builds exporting `*_v2`), so there these guards are no-ops:
// an instance of that build can never hold v2 state. Conditional deployments
// use their own pinned builds (tag `conditional-v2-artifacts`).
#[cfg(feature = "conditional-v2")]
use conditional_v2::{has_v2, require_not_v2};
#[cfg(not(feature = "conditional-v2"))]
fn has_v2(_env: &Env) -> bool {
    false
}
#[cfg(not(feature = "conditional-v2"))]
fn require_not_v2(_env: &Env) {}

#[contracttype]
#[derive(Clone)]
pub struct WorkflowTarget {
    pub address: Address,
    pub data: String,
}

#[contracttype]
pub enum Key {
    Admin,
    Asset,
    NextSteps,
    Version,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    InvalidAmount = 2,
}

const VERSION: u32 = 1;
const TTL_THRESHOLD: u32 = 50_000;
const TTL_EXTEND_TO: u32 = 500_000;
// The protected swap's quote expiry: at most this many ledgers ahead, the same
// cap as execute_v1 (`execution_v1::validate_context`).
const MAX_QUOTE_LEDGERS: u32 = 720;

#[contract]
pub struct DepositTrigger;

#[contractimpl]
impl DepositTrigger {
    pub fn __constructor(env: Env, admin: Address, asset: Address, next_steps: Val) {
        if env.storage().instance().has(&Key::Admin) || has_v2(&env) {
            panic_with_error!(&env, Error::AlreadyInitialized);
        }
        #[cfg(feature = "conditional-v2")]
        if let Some(init) = conditional_v2::tagged_init(&env, &next_steps) {
            conditional_v2::install(&env, &init, &admin, &asset, 0);
            return;
        }

        let next_steps = if let Ok(legacy) = Vec::<WorkflowTarget>::try_from_val(&env, &next_steps)
        {
            legacy
        } else {
            let config = RootConfig::try_from_val(&env, &next_steps)
                .unwrap_or_else(|_| execution_v1::fail(&env, ExecutionError::InvalidPolicy));
            execution_v1::require_contract(&env, &asset);
            execution_v1::require(
                &env,
                config.version == 1
                    && execution_v1::id_valid(&config.node_id)
                    && config.next_steps.len() == 1
                    && config.min_amount >= 0,
                ExecutionError::InvalidPolicy,
            );
            execution_v1::require_contract(&env, &config.next_steps.first().unwrap().address);
            execution_v1::require(
                &env,
                config.next_steps.first().unwrap().data.is_empty(),
                ExecutionError::InvalidPolicy,
            );
            let steps_val: Val = config.next_steps.into_val(&env);
            let result = Vec::<WorkflowTarget>::try_from_val(&env, &steps_val).unwrap();
            env.storage().instance().set(&PolicyKey::Root, &config);
            result
        };
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Asset, &asset);
        env.storage().instance().set(&Key::NextSteps, &next_steps);
        env.storage().instance().set(&Key::Version, &VERSION);
    }

    pub fn deposit(env: Env, from: Address, amount: i128) {
        require_not_v2(&env);
        execution_v1::require_legacy(&env);
        from.require_auth();
        if amount <= 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        bump_ttl(&env);

        let asset: Address = env.storage().instance().get(&Key::Asset).unwrap();
        let next_steps: Vec<WorkflowTarget> =
            env.storage().instance().get(&Key::NextSteps).unwrap();

        token::Client::new(&env, &asset).transfer(&from, env.current_contract_address(), &amount);

        #[allow(deprecated)]
        env.events()
            .publish((symbol_short!("deposit"), from), amount);

        for step in next_steps.iter() {
            token::Client::new(&env, &asset).transfer(
                &env.current_contract_address(),
                &step.address,
                &amount,
            );
            invoke_execute_step(&env, &step.address, &asset, &amount);
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn execute_v1(
        env: Env,
        payer: Address,
        asset: Address,
        amount: i128,
        nonce: BytesN<32>,
        expires_at_ledger: u32,
        bindings: Vec<Binding>,
        inputs: Vec<NodeInput>,
    ) {
        require_not_v2(&env);
        let config: RootConfig = env
            .storage()
            .instance()
            .get(&PolicyKey::Root)
            .unwrap_or_else(|| execution_v1::fail(&env, ExecutionError::Unsupported));
        let stored_asset: Address = env.storage().instance().get(&Key::Asset).unwrap();
        execution_v1::require(&env, asset == stored_asset, ExecutionError::Unauthorized);
        execution_v1::require(
            &env,
            amount >= config.min_amount,
            ExecutionError::InvalidAmount,
        );
        let context = ExecutionContext {
            payer: payer.clone(),
            root: env.current_contract_address(),
            asset: asset.clone(),
            funded_amount: amount,
            nonce: nonce.clone(),
            expires_at_ledger,
            bindings,
            inputs,
            index: 0,
        };
        execution_v1::validate_context(&env, &context);
        execution_v1::require(
            &env,
            context.bindings.first().unwrap().node_id == config.node_id,
            ExecutionError::InvalidInput,
        );
        // Validate every reviewed revision before pulling the payer's funds.
        for binding in context.bindings.iter() {
            let revision = if binding.contract_address == env.current_contract_address() {
                0
            } else {
                env.invoke_contract::<u64>(
                    &binding.contract_address,
                    &soroban_sdk::Symbol::new(&env, "config_revision"),
                    Vec::new(&env),
                )
            };
            execution_v1::require(
                &env,
                binding.expected_revision == revision,
                ExecutionError::StaleRevision,
            );
        }
        payer.require_auth();
        let key = PolicyKey::Nonce(payer.clone(), nonce);
        execution_v1::require(
            &env,
            !env.storage().temporary().has(&key),
            ExecutionError::Replayed,
        );
        env.storage().temporary().set(&key, &expires_at_ledger);
        let remaining = expires_at_ledger - env.ledger().sequence();
        env.storage()
            .temporary()
            .extend_ttl(&key, remaining, remaining);
        bump_ttl(&env);
        execution_v1::transfer_exact(
            &env,
            &asset,
            &payer,
            &env.current_contract_address(),
            amount,
        );
        execution_v1::forward(
            &env,
            context,
            &config.next_steps.first().unwrap().address,
            amount,
        );
        #[allow(deprecated)]
        env.events()
            .publish((symbol_short!("deposit"), payer), amount);
    }

    /// Payer-signed protected swap (Receive XLM -> Swap -> Pay USDC). The
    /// payer's signature covers every argument, including the output token,
    /// the minimum output and the quote expiry. Pulls `amount` of `asset` from
    /// the payer, moves it to the single next step (a protected-capable
    /// swapper) and calls its `execute_step_protected`; any failure reverts the
    /// whole transaction. Each `(payer, nonce)` is usable once.
    #[allow(clippy::too_many_arguments)]
    pub fn execute_swap_v1(
        env: Env,
        payer: Address,
        asset: Address,
        amount: i128,
        nonce: BytesN<32>,
        expires_at_ledger: u32,
        asset_out: Address,
        min_out: i128,
    ) {
        require_not_v2(&env);
        execution_v1::require_legacy(&env);
        let stored_asset: Address = env.storage().instance().get(&Key::Asset).unwrap();
        execution_v1::require(&env, asset == stored_asset, ExecutionError::Unauthorized);
        execution_v1::require(
            &env,
            amount > 0 && min_out > 0,
            ExecutionError::InvalidAmount,
        );
        let now = env.ledger().sequence();
        execution_v1::require(
            &env,
            expires_at_ledger > now && expires_at_ledger - now <= MAX_QUOTE_LEDGERS,
            ExecutionError::Expired,
        );
        execution_v1::require_wallet(&env, &payer);
        let next_steps: Vec<WorkflowTarget> =
            env.storage().instance().get(&Key::NextSteps).unwrap();
        execution_v1::require(&env, next_steps.len() == 1, ExecutionError::Unsupported);
        payer.require_auth();
        let key = PolicyKey::Nonce(payer.clone(), nonce);
        execution_v1::require(
            &env,
            !env.storage().temporary().has(&key),
            ExecutionError::Replayed,
        );
        env.storage().temporary().set(&key, &expires_at_ledger);
        let remaining = expires_at_ledger - now;
        env.storage()
            .temporary()
            .extend_ttl(&key, remaining, remaining);
        bump_ttl(&env);
        let swapper = next_steps.first().unwrap().address;
        let me = env.current_contract_address();
        execution_v1::transfer_exact(&env, &asset, &payer, &me, amount);
        execution_v1::transfer_exact(&env, &asset, &me, &swapper, amount);
        env.invoke_contract::<()>(
            &swapper,
            &soroban_sdk::Symbol::new(&env, "execute_step_protected"),
            vec![
                &env,
                asset.into_val(&env),
                amount.into_val(&env),
                asset_out.into_val(&env),
                min_out.into_val(&env),
                expires_at_ledger.into_val(&env),
            ],
        );
        #[allow(deprecated)]
        env.events()
            .publish((symbol_short!("deposit"), payer), amount);
    }

    pub fn capabilities(env: Env) -> Capabilities {
        require_not_v2(&env);
        execution_v1::capabilities(&env)
    }
    /// One atomic admin-authorized update of the complete conserved path.
    /// Every accepted obligation is checked before any stored term is changed.
    pub fn mutate_v1(env: Env, bindings: Vec<Binding>, changes: Vec<NodeMutation>) {
        require_not_v2(&env);
        let config = Self::field_policy(env.clone());
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        let context = MutationContext {
            root: env.current_contract_address(),
            admin,
            asset: env.storage().instance().get(&Key::Asset).unwrap(),
            bindings,
            changes,
            index: 0,
        };
        execution_v1::preflight_mutation(
            &env,
            &context,
            &config.node_id,
            &config.next_steps.first().unwrap().address,
        );
        execution_v1::forward_mutation(&env, context, &config.next_steps);
        bump_ttl(&env);
    }
    pub fn config_revision(env: Env) -> u64 {
        require_not_v2(&env);
        execution_v1::revision(&env)
    }
    pub fn field_policy(env: Env) -> RootConfig {
        require_not_v2(&env);
        env.storage()
            .instance()
            .get(&PolicyKey::Root)
            .unwrap_or_else(|| execution_v1::fail(&env, ExecutionError::Unsupported))
    }
    pub fn current_config(env: Env) -> RootState {
        require_not_v2(&env);
        RootState {
            policy: Self::field_policy(env.clone()),
            revision: execution_v1::revision(&env),
            asset: env.storage().instance().get(&Key::Asset).unwrap(),
        }
    }

    pub fn next_steps(env: Env) -> Vec<WorkflowTarget> {
        require_not_v2(&env);
        env.storage().instance().get(&Key::NextSteps).unwrap()
    }

    pub fn asset(env: Env) -> Address {
        require_not_v2(&env);
        env.storage().instance().get(&Key::Asset).unwrap()
    }
}

#[cfg(feature = "conditional-v2")]
#[contractimpl]
impl DepositTrigger {
    pub fn mutate_v2(
        env: Env,
        bindings: Vec<conditional_v2::GraphBindingV2>,
        changes: Vec<conditional_v2::NodeChangeV2>,
    ) {
        conditional_v2::mutate_root(&env, bindings, changes);
    }
    pub fn capabilities_v2(env: Env) -> conditional_v2::CapabilitiesV2 {
        conditional_v2::capabilities(&env)
    }
    pub fn graph_manifest_v2(env: Env) -> conditional_v2::GraphManifestV2 {
        conditional_v2::manifest(&env)
    }
    pub fn field_policy_v2(env: Env) -> conditional_v2::NodeStateV2 {
        conditional_v2::initial(&env)
    }
    pub fn initial_config_v2(env: Env) -> conditional_v2::NodeStateV2 {
        conditional_v2::initial(&env)
    }
    pub fn current_config_v2(env: Env) -> conditional_v2::NodeStateV2 {
        conditional_v2::current(&env)
    }
    pub fn config_revision_v2(env: Env) -> u64 {
        conditional_v2::current(&env).revision
    }
    pub fn mutation_status_v2(env: Env) -> conditional_v2::MutationStatusV2 {
        conditional_v2::status(&env)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn execute_v2(
        env: Env,
        payer: Address,
        asset: Address,
        amount: i128,
        nonce: BytesN<32>,
        expires_at_ledger: u32,
        bindings: Vec<conditional_v2::GraphBindingV2>,
        inputs: Vec<NodeInput>,
        route: conditional_v2::RouteV2,
    ) {
        conditional_v2::execute_root(
            &env,
            conditional_v2::ExecutionContextV2 {
                payer,
                root: env.current_contract_address(),
                asset,
                funded_amount: amount,
                nonce,
                expires_at_ledger,
                bindings,
                inputs,
                route,
            },
        );
    }
}

fn bump_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn invoke_execute_step(env: &Env, target: &Address, asset: &Address, amount: &i128) {
    let func = soroban_sdk::Symbol::new(env, "execute_step");
    env.invoke_contract::<()>(
        target,
        &func,
        vec![env, asset.into_val(env), amount.into_val(env)],
    );
}

#[cfg(test)]
#[path = "../../../payment-test-token.rs"]
mod payment_test_token;

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::{contract, contractimpl, token, vec, Env};

    #[contract]
    pub struct Dummy;

    #[contractimpl]
    impl Dummy {
        pub fn __constructor(_env: Env) {}
        pub fn execute_step(_env: Env, _asset: Address, _amount: i128) {}
    }

    #[test]
    fn deposit_forwards_to_next() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(admin.clone());
        let sac = token::StellarAssetClient::new(&env, &asset.address());
        let tok = token::TokenClient::new(&env, &asset.address());

        let user = Address::generate(&env);
        sac.mint(&user, &1_000);

        let next = env.register(Dummy, ());
        let next_steps = vec![
            &env,
            WorkflowTarget {
                address: next.clone(),
                data: String::from_str(&env, ""),
            },
        ];

        let contract_id = env.register(DepositTrigger, (admin, asset.address(), next_steps));
        let client = DepositTriggerClient::new(&env, &contract_id);

        client.deposit(&user, &500);

        assert_eq!(tok.balance(&user), 500);
        assert_eq!(tok.balance(&contract_id), 0);
        assert_eq!(tok.balance(&next), 500);
    }

    // The feature-off `has_v2` / `require_not_v2` stand-ins are no-ops. That is
    // safe only because this build can never install v2 state: a conditional-v2
    // tagged constructor argument ({version: 2, manifest, node_id}) is neither a
    // legacy next-step list nor a RootConfig, so the constructor fails (the host
    // cannot decode the map as a RootConfig and traps) and no instance is created.
    // Legacy construction is covered by `deposit_forwards_to_next`.
    #[cfg(not(feature = "conditional-v2"))]
    #[test]
    #[should_panic(expected = "constructor invocation has failed")]
    fn conditional_v2_init_is_refused_without_the_feature() {
        use soroban_sdk::{Map, Symbol};
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(admin.clone());
        let mut tagged: Map<Symbol, Val> = Map::new(&env);
        tagged.set(Symbol::new(&env, "version"), 2u32.into_val(&env));
        tagged.set(
            Symbol::new(&env, "manifest"),
            Map::<Symbol, Val>::new(&env).into_val(&env),
        );
        tagged.set(
            Symbol::new(&env, "node_id"),
            String::from_str(&env, "root").into_val(&env),
        );
        env.register(DepositTrigger, (admin, asset.address(), tagged));
    }

    // ---------------------------------------------------------------------
    // Protected swap: execute_swap_v1 (Sprint 2 D1, #1278).
    // ---------------------------------------------------------------------
    mod protected {
        use super::super::*;
        use soroban_sdk::testutils::MockAuthInvoke;
        use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
        use soroban_sdk::{
            contract, contracterror, contractimpl, contracttype, token, vec, xdr, Env,
        };

        const SEQ: u32 = 1_000;

        #[contracterror]
        #[derive(Copy, Clone, Debug, Eq, PartialEq)]
        #[repr(u32)]
        pub enum StepError {
            SwapFailed = 77,
        }

        #[contracttype]
        pub enum StepKey {
            Calls,
            Fail,
        }

        /// Stands in for a protected-capable swapper: records each call, checks
        /// it already holds the funds, and can be told to fail.
        #[contract]
        pub struct ProtectedStep;

        #[contractimpl]
        impl ProtectedStep {
            pub fn __constructor(env: Env) {
                env.storage().instance().set(&StepKey::Calls, &0u32);
                env.storage().instance().set(&StepKey::Fail, &false);
            }
            pub fn set_fail(env: Env, on: bool) {
                env.storage().instance().set(&StepKey::Fail, &on);
            }
            pub fn calls(env: Env) -> u32 {
                env.storage().instance().get(&StepKey::Calls).unwrap()
            }
            pub fn execute_step_protected(
                env: Env,
                asset: Address,
                amount: i128,
                asset_out: Address,
                min_out: i128,
                expires_at_ledger: u32,
            ) {
                let fail: bool = env.storage().instance().get(&StepKey::Fail).unwrap();
                if fail {
                    panic_with_error!(&env, StepError::SwapFailed);
                }
                let me = env.current_contract_address();
                assert!(token::Client::new(&env, &asset).balance(&me) >= amount);
                let calls: u32 = env.storage().instance().get(&StepKey::Calls).unwrap();
                env.storage().instance().set(&StepKey::Calls, &(calls + 1));
                env.storage().instance().set(
                    &(symbol_short!("last"), calls),
                    &(asset, amount, asset_out, min_out, expires_at_ledger),
                );
            }
            pub fn last(env: Env, index: u32) -> (Address, i128, Address, i128, u32) {
                env.storage()
                    .instance()
                    .get(&(symbol_short!("last"), index))
                    .unwrap()
            }
        }

        /// A next step without the protected entry point (a plain Pay, say).
        #[contract]
        pub struct PlainStep;

        #[contractimpl]
        impl PlainStep {
            pub fn __constructor(_env: Env) {}
            pub fn execute_step(_env: Env, _asset: Address, _amount: i128) {}
        }

        fn wallet(env: &Env, byte: u8) -> Address {
            Address::try_from_val(
                env,
                &xdr::ScVal::Address(xdr::ScAddress::Account(xdr::AccountId(
                    xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256([byte; 32])),
                ))),
            )
            .unwrap()
        }

        struct World {
            env: Env,
            asset: token::TokenClient<'static>,
            asset_out: Address,
            payer: Address,
            step: Address,
            trigger: Address,
        }

        fn target(env: &Env, address: &Address) -> WorkflowTarget {
            WorkflowTarget {
                address: address.clone(),
                data: String::from_str(env, ""),
            }
        }

        fn world_with(steps: impl Fn(&Env, &Address) -> Vec<WorkflowTarget>) -> World {
            let env = Env::default();
            env.ledger().set_sequence_number(SEQ);
            let admin = Address::generate(&env);
            // A wallet (G...) payer needs a token without trustlines.
            let asset = env.register(crate::payment_test_token::WideToken, ());
            let asset_out = env
                .register_stellar_asset_contract_v2(admin.clone())
                .address();
            let payer = wallet(&env, 7);
            crate::payment_test_token::WideTokenClient::new(&env, &asset).mint(&payer, &1_000);
            let step = env.register(ProtectedStep, ());
            let next = steps(&env, &step);
            let trigger = env.register(DepositTrigger, (admin, asset.clone(), next));
            let env2 = env.clone();
            World {
                asset: token::TokenClient::new(&env2, &asset),
                env,
                asset_out,
                payer,
                step,
                trigger,
            }
        }

        fn world() -> World {
            world_with(|env, step| vec![env, target(env, step)])
        }

        fn nonce(env: &Env, byte: u8) -> BytesN<32> {
            BytesN::from_array(env, &[byte; 32])
        }

        fn code(c: ExecutionError) -> Option<Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
            Some(Ok(soroban_sdk::Error::from_contract_error(c as u32)))
        }

        fn call(
            w: &World,
            amount: i128,
            n: u8,
            expires: u32,
            min_out: i128,
        ) -> Option<Result<soroban_sdk::Error, soroban_sdk::InvokeError>> {
            DepositTriggerClient::new(&w.env, &w.trigger)
                .try_execute_swap_v1(
                    &w.payer,
                    &w.asset.address,
                    &amount,
                    &nonce(&w.env, n),
                    &expires,
                    &w.asset_out,
                    &min_out,
                )
                .err()
        }

        fn balances(w: &World) -> [i128; 3] {
            [
                w.asset.balance(&w.payer),
                w.asset.balance(&w.trigger),
                w.asset.balance(&w.step),
            ]
        }

        #[test]
        fn moves_the_funds_to_the_swapper_and_passes_the_signed_limits() {
            let w = world();
            w.env.mock_all_auths();
            assert_eq!(call(&w, 400, 1, SEQ + 12, 250), None);
            // The existing `deposit` event: exactly one from the trigger, with
            // the payer as topic and the amount as data.
            let events = w.env.events().all().filter_by_contract(&w.trigger);
            assert_eq!(events.events().len(), 1);
            let xdr::ContractEventBody::V0(body) = &events.events()[0].body;
            assert_eq!(
                body.topics[0],
                xdr::ScVal::Symbol("deposit".try_into().unwrap())
            );
            assert_eq!(
                body.topics[1],
                xdr::ScVal::Address(xdr::ScAddress::Account(xdr::AccountId(
                    xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256([7; 32]))
                )))
            );
            assert_eq!(
                body.data,
                xdr::ScVal::I128(xdr::Int128Parts { hi: 0, lo: 400 })
            );
            assert_eq!(balances(&w), [600, 0, 400]);
            let step = ProtectedStepClient::new(&w.env, &w.step);
            assert_eq!(step.calls(), 1);
            assert_eq!(
                step.last(&0),
                (
                    w.asset.address.clone(),
                    400,
                    w.asset_out.clone(),
                    250,
                    SEQ + 12
                )
            );
        }

        #[test]
        fn a_used_approval_is_replayed_in_a_new_transaction() {
            let w = world();
            w.env.mock_all_auths();
            assert_eq!(call(&w, 100, 1, SEQ + 12, 50), None);
            let before = balances(&w);
            assert_eq!(
                call(&w, 100, 1, SEQ + 12, 50),
                code(ExecutionError::Replayed)
            );
            assert_eq!(balances(&w), before, "no second payment");
            assert_eq!(ProtectedStepClient::new(&w.env, &w.step).calls(), 1);
            // A fresh nonce is accepted.
            assert_eq!(call(&w, 100, 2, SEQ + 12, 50), None);
        }

        /// The payer is the source account; the entry authorizes exactly these
        /// arguments and the nested transfer, as the payer's wallet signs it.
        fn sign(w: &World, n: &BytesN<32>, min_out: i128, expires: u32, asset_out: &Address) {
            w.env
                .host()
                .set_source_account(xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(
                    xdr::Uint256([7; 32]),
                )))
                .unwrap();
            let args: Vec<Val> = (
                w.payer.clone(),
                w.asset.address.clone(),
                100i128,
                n.clone(),
                expires,
                asset_out.clone(),
                min_out,
            )
                .into_val(&w.env);
            w.env.set_auths(&[xdr::SorobanAuthorizationEntry {
                credentials: xdr::SorobanCredentials::SourceAccount,
                root_invocation: (&MockAuthInvoke {
                    contract: &w.trigger,
                    fn_name: "execute_swap_v1",
                    args,
                    sub_invokes: &[MockAuthInvoke {
                        contract: &w.asset.address,
                        fn_name: "transfer",
                        args: (w.payer.clone(), w.trigger.clone(), 100i128).into_val(&w.env),
                        sub_invokes: &[],
                    }],
                })
                    .into(),
            }]);
        }

        // Each refusal below panics with the host's authorization error, so the
        // call fails because the payer's signature does not cover it.
        #[test]
        #[should_panic(expected = "Error(Auth, InvalidAction)")]
        fn an_unsigned_call_is_refused_by_auth() {
            let w = world();
            DepositTriggerClient::new(&w.env, &w.trigger).execute_swap_v1(
                &w.payer,
                &w.asset.address,
                &100,
                &nonce(&w.env, 3),
                &(SEQ + 12),
                &w.asset_out,
                &50,
            );
        }

        #[test]
        #[should_panic(expected = "Error(Auth, InvalidAction)")]
        fn a_lower_min_out_than_signed_is_refused_by_auth() {
            let w = world();
            let n = nonce(&w.env, 3);
            sign(&w, &n, 50, SEQ + 12, &w.asset_out);
            DepositTriggerClient::new(&w.env, &w.trigger).execute_swap_v1(
                &w.payer,
                &w.asset.address,
                &100,
                &n,
                &(SEQ + 12),
                &w.asset_out,
                &49,
            );
        }

        #[test]
        #[should_panic(expected = "Error(Auth, InvalidAction)")]
        fn a_later_expiry_than_signed_is_refused_by_auth() {
            let w = world();
            let n = nonce(&w.env, 3);
            sign(&w, &n, 50, SEQ + 12, &w.asset_out);
            DepositTriggerClient::new(&w.env, &w.trigger).execute_swap_v1(
                &w.payer,
                &w.asset.address,
                &100,
                &n,
                &(SEQ + 13),
                &w.asset_out,
                &50,
            );
        }

        #[test]
        #[should_panic(expected = "Error(Auth, InvalidAction)")]
        fn another_output_token_than_signed_is_refused_by_auth() {
            let w = world();
            let n = nonce(&w.env, 3);
            sign(&w, &n, 50, SEQ + 12, &w.asset_out);
            let other = w
                .env
                .register_stellar_asset_contract_v2(Address::generate(&w.env))
                .address();
            DepositTriggerClient::new(&w.env, &w.trigger).execute_swap_v1(
                &w.payer,
                &w.asset.address,
                &100,
                &n,
                &(SEQ + 12),
                &other,
                &50,
            );
        }

        #[test]
        fn the_signed_arguments_go_through() {
            let w = world();
            let n = nonce(&w.env, 3);
            sign(&w, &n, 50, SEQ + 12, &w.asset_out);
            DepositTriggerClient::new(&w.env, &w.trigger).execute_swap_v1(
                &w.payer,
                &w.asset.address,
                &100,
                &n,
                &(SEQ + 12),
                &w.asset_out,
                &50,
            );
            assert_eq!(balances(&w), [900, 0, 100]);
        }

        #[test]
        fn expiry_boundaries() {
            let w = world();
            w.env.mock_all_auths();
            for (n, expires) in [(1u8, SEQ - 1), (2, SEQ), (3, SEQ + MAX_QUOTE_LEDGERS + 1)] {
                assert_eq!(
                    call(&w, 10, n, expires, 5),
                    code(ExecutionError::Expired),
                    "{expires}"
                );
            }
            assert_eq!(balances(&w), [1_000, 0, 0]);
            assert_eq!(call(&w, 10, 4, SEQ + 1, 5), None);
            assert_eq!(call(&w, 10, 5, SEQ + MAX_QUOTE_LEDGERS, 5), None);
        }

        #[test]
        fn input_checks() {
            let w = world();
            w.env.mock_all_auths();
            assert_eq!(
                call(&w, 0, 1, SEQ + 12, 5),
                code(ExecutionError::InvalidAmount)
            );
            assert_eq!(
                call(&w, 10, 1, SEQ + 12, 0),
                code(ExecutionError::InvalidAmount)
            );
            assert_eq!(
                call(&w, 10, 1, SEQ + 12, -1),
                code(ExecutionError::InvalidAmount)
            );
            // More than the payer holds: transfer_exact refuses before moving.
            assert_eq!(
                call(&w, 1_001, 1, SEQ + 12, 5),
                code(ExecutionError::InvalidAmount)
            );
            let client = DepositTriggerClient::new(&w.env, &w.trigger);
            let other = w
                .env
                .register_stellar_asset_contract_v2(Address::generate(&w.env))
                .address();
            assert_eq!(
                client
                    .try_execute_swap_v1(
                        &w.payer,
                        &other,
                        &10,
                        &nonce(&w.env, 1),
                        &(SEQ + 12),
                        &w.asset_out,
                        &5
                    )
                    .err(),
                code(ExecutionError::Unauthorized)
            );
            // A contract (C...) payer is refused: payers are wallets only.
            let contract_payer = Address::generate(&w.env);
            assert_eq!(
                client
                    .try_execute_swap_v1(
                        &contract_payer,
                        &w.asset.address,
                        &10,
                        &nonce(&w.env, 1),
                        &(SEQ + 12),
                        &w.asset_out,
                        &5
                    )
                    .err(),
                code(ExecutionError::InvalidInput)
            );
            assert_eq!(balances(&w), [1_000, 0, 0]);
        }

        #[test]
        fn a_failed_swap_reverts_everything_and_leaves_the_nonce_unused() {
            let w = world();
            w.env.mock_all_auths();
            let step = ProtectedStepClient::new(&w.env, &w.step);
            step.set_fail(&true);
            assert_eq!(
                call(&w, 100, 1, SEQ + 12, 50),
                Some(Ok(soroban_sdk::Error::from_contract_error(
                    StepError::SwapFailed as u32
                )))
            );
            assert_eq!(balances(&w), [1_000, 0, 0], "no funds moved");
            step.set_fail(&false);
            assert_eq!(
                call(&w, 100, 1, SEQ + 12, 50),
                None,
                "same nonce still usable"
            );
        }

        #[test]
        fn a_next_step_without_the_protected_entry_point_reverts() {
            let w = world_with(|env, _| {
                let plain = env.register(PlainStep, ());
                vec![env, target(env, &plain)]
            });
            w.env.mock_all_auths();
            assert!(call(&w, 100, 1, SEQ + 12, 50).is_some());
            assert_eq!(w.asset.balance(&w.payer), 1_000, "no funds moved");
            assert_eq!(w.asset.balance(&w.trigger), 0);
        }

        #[test]
        fn no_next_step_is_unsupported() {
            let w = world_with(|env, _| Vec::new(env));
            w.env.mock_all_auths();
            assert_eq!(
                call(&w, 100, 1, SEQ + 12, 50),
                code(ExecutionError::Unsupported)
            );
            assert_eq!(balances(&w), [1_000, 0, 0]);
        }

        #[test]
        fn more_than_one_next_step_is_unsupported() {
            let w = world_with(|env, step| {
                let plain = env.register(PlainStep, ());
                vec![env, target(env, step), target(env, &plain)]
            });
            w.env.mock_all_auths();
            assert_eq!(
                call(&w, 100, 1, SEQ + 12, 50),
                code(ExecutionError::Unsupported)
            );
            assert_eq!(balances(&w), [1_000, 0, 0]);
        }

        #[test]
        fn a_policy_configured_trigger_is_unsupported() {
            let env = Env::default();
            env.ledger().set_sequence_number(SEQ);
            env.mock_all_auths();
            let admin = Address::generate(&env);
            let asset = env
                .register_stellar_asset_contract_v2(admin.clone())
                .address();
            let step = env.register(ProtectedStep, ());
            let config = RootConfig {
                version: 1,
                node_id: String::from_str(&env, "root"),
                next_steps: vec![
                    &env,
                    execution_v1::Target {
                        address: step.clone(),
                        data: String::from_str(&env, ""),
                    },
                ],
                min_amount: 0,
            };
            let trigger = env.register(DepositTrigger, (admin, asset.clone(), config));
            let payer = wallet(&env, 9);
            let out = env
                .register_stellar_asset_contract_v2(Address::generate(&env))
                .address();
            assert_eq!(
                DepositTriggerClient::new(&env, &trigger)
                    .try_execute_swap_v1(
                        &payer,
                        &asset,
                        &10,
                        &nonce(&env, 1),
                        &(SEQ + 12),
                        &out,
                        &5
                    )
                    .err(),
                code(ExecutionError::Unsupported)
            );
        }
    }
}
