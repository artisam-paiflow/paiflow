//! End-to-end protected swap: Receive XLM -> Swap -> Pay (or Split) USDC with
//! the real trigger, swapper and payer/splitter contracts (Sprint 2 D1, #1279).
//! The payer authorizes as the transaction's source account, exactly as a
//! wallet signs; every other authorization is the real invoker or
//! pre-authorization path, nothing is mocked. The shipped variants (ignored)
//! run the same flows against the exact release and registered `.wasm` files,
//! each hash asserted.
#[path = "../../../payment-test-token.rs"]
mod payment_test_token;
#[path = "../../../soroswap-mock.rs"]
mod soroswap_mock;

use deposit_trigger::{DepositTrigger, DepositTriggerClient};
use payment_test_token::{WideToken, WideTokenClient};
use soroban_sdk::testutils::{Address as _, Ledger as _, MockAuthInvoke};
use soroban_sdk::{vec, xdr, Address, BytesN, Env, IntoVal, String, TryFromVal, Val, Vec};
use soroswap_mock::{MockPair, MockRouter, MockRouterClient};

const SEQ: u32 = 1_000;
const U: i128 = 10_000_000; // one token unit in stroops
const RESERVE: i128 = 100_000 * U;
const PAYER_FUNDS: i128 = 1_000 * U;
const SWAP_IN: i128 = 10 * U;

type Failure = Option<Result<soroban_sdk::Error, soroban_sdk::InvokeError>>;

/// The contract error a rejected payment must fail with.
fn failed_with(code: u32) -> Failure {
    Some(Ok(soroban_sdk::Error::from_contract_error(code)))
}
const ROUTER_INSUFFICIENT_OUTPUT: u32 = 507;
const ROUTER_DEADLINE_EXPIRED: u32 = 503;
const SWAPPER_INSUFFICIENT_OUTPUT: u32 = 4;
const EXPIRED: u32 = 107; // ExecutionError::Expired
const REPLAYED: u32 = 108; // ExecutionError::Replayed

/// What the next step after the swapper is.
#[derive(Clone, Copy)]
enum Step {
    /// Pay with `percentage_bps` (10_000 = the full amount) or a fixed `amount`.
    Pay { percentage_bps: u32, amount: i128 },
    /// A percentage Split over two recipients.
    Split { first_bps: u32 },
}

const FULL_PAY: Step = Step::Pay {
    percentage_bps: 10_000,
    amount: 0,
};

/// Which bytes run: the crates compiled into this test, or the shipped files.
#[derive(Clone, Copy)]
enum Code {
    Native,
    Shipped,
}

struct World {
    env: Env,
    xlm: Address,
    usdc: Address,
    pair: Address,
    router: Address,
    trigger: Address,
    swapper: Address,
    step: Address,
    payer: Address,
    recipients: std::vec::Vec<Address>,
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

/// The exact bytes the shipped variants must run: the D1 trigger and swapper
/// release builds, and the registered PAYER and SPLITTER every factory
/// deployment uses (both reproduce from ebe8692e).
fn expected_hash(name: &str) -> &'static str {
    match name {
        "deposit_trigger" => "9404daa608b8002cbe5c32413f92ec2efa71c44bf3d631190c672b5eaeec98cf",
        "paiflow_swapper" => "0d39bd89386a82702baf59eb44dd0c2cf72e518a5c16e94ef3e15ff1ff4be78e",
        "payer" => "dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318",
        "paiflow_splitter" => "589df78f21dfacceaefb59a2b66b019afb487090c3cd31beaf04d5f540768da9",
        _ => unreachable!(),
    }
}

/// `$PROTECTED_SWAP_WASM_DIR/<name>.wasm` for the D1 builds, or the registered
/// builds at `$PROTECTED_SWAP_PAYER_WASM` / `$PROTECTED_SWAP_SPLITTER_WASM`.
fn shipped(name: &str) -> std::vec::Vec<u8> {
    let var = |key: &str| std::env::var(key).unwrap_or_else(|_| panic!("{key} is not set"));
    let path = match name {
        "payer" => var("PROTECTED_SWAP_PAYER_WASM"),
        "paiflow_splitter" => var("PROTECTED_SWAP_SPLITTER_WASM"),
        _ => format!("{}/{name}.wasm", var("PROTECTED_SWAP_WASM_DIR")),
    };
    std::fs::read(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn sha256_hex(env: &Env, bytes: &[u8]) -> std::string::String {
    let hash = env
        .crypto()
        .sha256(&soroban_sdk::Bytes::from_slice(env, bytes))
        .to_array();
    hash.iter().map(|b| format!("{b:02x}")).collect()
}

fn register(env: &Env, code: Code, at: &Address, name: &str, args: Vec<Val>) {
    match (code, name) {
        (Code::Native, "deposit_trigger") => {
            env.register_at(at, DepositTrigger, args);
        }
        (Code::Native, "paiflow_swapper") => {
            env.register_at(at, paiflow_swapper::Swapper, args);
        }
        (Code::Native, "payer") => {
            env.register_at(at, payer::Payer, args);
        }
        (Code::Native, "paiflow_splitter") => {
            env.register_at(at, paiflow_splitter::Splitter, args);
        }
        (Code::Shipped, _) => {
            let bytes = shipped(name);
            let hash = sha256_hex(env, &bytes);
            assert_eq!(
                hash,
                expected_hash(name),
                "{name}.wasm is not the expected build"
            );
            std::println!("{name}.wasm sha256 {hash} (expected build)");
            env.register_at(at, bytes.as_slice(), args);
        }
        _ => unreachable!(),
    }
}

fn world(step: Step, code: Code) -> World {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_sequence_number(SEQ);
    env.ledger().set_timestamp(1_800_000_000);
    let admin = Address::generate(&env);
    let xlm = env.register(WideToken, ());
    let usdc = env.register(WideToken, ());
    let pair = env.register(MockPair, (xlm.clone(), usdc.clone()));
    let router = env.register(MockRouter, (pair.clone(),));
    WideTokenClient::new(&env, &xlm).mint(&pair, &RESERVE);
    WideTokenClient::new(&env, &usdc).mint(&pair, &RESERVE);
    let payer = wallet(&env, 7);
    WideTokenClient::new(&env, &xlm).mint(&payer, &PAYER_FUNDS);

    // Addresses first, so each contract can name its neighbours at construction.
    let trigger = Address::generate(&env);
    let swapper = Address::generate(&env);
    let step_addr = Address::generate(&env);
    let recipients: std::vec::Vec<Address> = (0..2).map(|_| Address::generate(&env)).collect();
    let target = deposit_trigger::WorkflowTarget {
        address: swapper.clone(),
        data: String::from_str(&env, ""),
    };
    let trigger_args: Vec<Val> = (admin.clone(), xlm.clone(), vec![&env, target]).into_val(&env);
    register(&env, code, &trigger, "deposit_trigger", trigger_args);
    let swapper_next = vec![
        &env,
        paiflow_swapper::WorkflowTarget {
            address: step_addr.clone(),
            data: String::from_str(&env, ""),
        },
    ];
    let swapper_args: Vec<Val> = (
        admin.clone(),
        xlm.clone(),
        usdc.clone(),
        100u32,
        router.clone(),
        300u64,
        trigger.clone(),
        swapper_next,
    )
        .into_val(&env);
    register(&env, code, &swapper, "paiflow_swapper", swapper_args);
    match step {
        Step::Pay {
            percentage_bps,
            amount,
        } => {
            let args: Vec<Val> = (
                admin.clone(),
                usdc.clone(),
                recipients[0].clone(),
                amount,
                percentage_bps,
                Vec::<payer::WorkflowTarget>::new(&env),
                swapper.clone(),
            )
                .into_val(&env);
            register(&env, code, &step_addr, "payer", args);
        }
        Step::Split { first_bps } => {
            let rows = vec![
                &env,
                paiflow_splitter::Recipient {
                    address: recipients[0].clone(),
                    bps: first_bps,
                    amount: 0,
                },
                paiflow_splitter::Recipient {
                    address: recipients[1].clone(),
                    bps: 10_000 - first_bps,
                    amount: 0,
                },
            ];
            let args: Vec<Val> = (
                admin.clone(),
                usdc.clone(),
                rows,
                0i128,
                swapper.clone(),
                Vec::<paiflow_splitter::WorkflowTarget>::new(&env),
            )
                .into_val(&env);
            register(&env, code, &step_addr, "paiflow_splitter", args);
        }
    }
    World {
        env,
        xlm,
        usdc,
        pair,
        router,
        trigger,
        swapper,
        step: step_addr,
        payer,
        recipients,
    }
}

impl World {
    fn xlm(&self, who: &Address) -> i128 {
        WideTokenClient::new(&self.env, &self.xlm).balance(who)
    }
    fn usdc(&self, who: &Address) -> i128 {
        WideTokenClient::new(&self.env, &self.usdc).balance(who)
    }
    fn quote(&self, amount: i128) -> i128 {
        // The mock router's constant-product output with Soroswap's 0.3% fee.
        let (r_in, r_out) = (self.xlm(&self.pair), self.usdc(&self.pair));
        amount * 997 * r_out / (r_in * 1000 + amount * 997)
    }
    /// The payer signs exactly these arguments (and the nested transfer).
    fn sign(&self, amount: i128, n: u8, expires: u32, min_out: i128) {
        self.env
            .host()
            .set_source_account(xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(
                xdr::Uint256([7; 32]),
            )))
            .unwrap();
        let args: Vec<Val> = (
            self.payer.clone(),
            self.xlm.clone(),
            amount,
            BytesN::from_array(&self.env, &[n; 32]),
            expires,
            self.usdc.clone(),
            min_out,
        )
            .into_val(&self.env);
        self.env.set_auths(&[xdr::SorobanAuthorizationEntry {
            credentials: xdr::SorobanCredentials::SourceAccount,
            root_invocation: (&MockAuthInvoke {
                contract: &self.trigger,
                fn_name: "execute_swap_v1",
                args,
                sub_invokes: &[MockAuthInvoke {
                    contract: &self.xlm,
                    fn_name: "transfer",
                    args: (self.payer.clone(), self.trigger.clone(), amount).into_val(&self.env),
                    sub_invokes: &[],
                }],
            })
                .into(),
        }]);
    }
    /// Signs and submits one protected swap; `None` if it succeeded, else the error.
    fn pay(&self, amount: i128, n: u8, expires: u32, min_out: i128) -> Failure {
        self.sign(amount, n, expires, min_out);
        DepositTriggerClient::new(&self.env, &self.trigger)
            .try_execute_swap_v1(
                &self.payer,
                &self.xlm,
                &amount,
                &BytesN::from_array(&self.env, &[n; 32]),
                &expires,
                &self.usdc,
                &min_out,
            )
            .err()
    }
    /// Every balance a rejected payment must leave untouched.
    fn ledger(&self) -> std::vec::Vec<i128> {
        let mut out = std::vec![
            self.xlm(&self.payer),
            self.xlm(&self.trigger),
            self.xlm(&self.swapper),
            self.usdc(&self.swapper),
            self.usdc(&self.step),
            self.xlm(&self.pair),
            self.usdc(&self.pair),
        ];
        out.extend(self.recipients.iter().map(|r| self.usdc(r)));
        out
    }
    /// The trigger and swapper keep nothing; the pool moved by exactly this swap.
    fn assert_settled(&self, out: i128) {
        assert_eq!(self.xlm(&self.trigger), 0, "trigger XLM");
        assert_eq!(self.xlm(&self.swapper), 0, "swapper XLM");
        assert_eq!(self.usdc(&self.swapper), 0, "swapper USDC");
        assert_eq!(self.xlm(&self.payer), PAYER_FUNDS - SWAP_IN, "payer XLM");
        assert_eq!(self.xlm(&self.pair), RESERVE + SWAP_IN);
        assert_eq!(self.usdc(&self.pair), RESERVE - out);
    }
}

/// Full-amount Pay at the tight point: min_out equals the output exactly.
fn full_amount_pay(code: Code) {
    let w = world(FULL_PAY, code);
    let out = w.quote(SWAP_IN);
    assert_eq!(w.pay(SWAP_IN, 1, SEQ + 12, out), None);
    assert_eq!(
        w.usdc(&w.recipients[0]),
        out,
        "the whole output, = the minimum"
    );
    assert_eq!(w.usdc(&w.step), 0, "the payer contract keeps nothing");
    w.assert_settled(out);
}

/// Percentage Pay: exactly floor(out * bps / 10_000), so at least that share of
/// the minimum; the payer contract keeps the rest (no next step).
fn percentage_pay(code: Code) {
    let w = world(
        Step::Pay {
            percentage_bps: 2_500,
            amount: 0,
        },
        code,
    );
    let out = w.quote(SWAP_IN);
    let min_out = out;
    assert_eq!(w.pay(SWAP_IN, 1, SEQ + 12, min_out), None);
    let paid = w.usdc(&w.recipients[0]);
    assert_eq!(paid, out * 2_500 / 10_000);
    assert!(paid >= min_out * 2_500 / 10_000);
    assert_eq!(w.usdc(&w.step), out - paid);
    w.assert_settled(out);
}

/// Fixed Pay: exactly min(fixed, out), so at least min(fixed, min_out).
fn fixed_pay(code: Code) {
    for fixed in [3 * U, 50 * U] {
        let w = world(
            Step::Pay {
                percentage_bps: 0,
                amount: fixed,
            },
            code,
        );
        let out = w.quote(SWAP_IN);
        assert_eq!(w.pay(SWAP_IN, 1, SEQ + 12, out), None);
        let paid = w.usdc(&w.recipients[0]);
        assert_eq!(paid, fixed.min(out), "fixed = {fixed}");
        assert_eq!(w.usdc(&w.step), out - paid);
        w.assert_settled(out);
    }
}

/// Percentage Split 60/40: the first gets floor(out * 60%), the last the rest.
fn percentage_split(code: Code) {
    let w = world(Step::Split { first_bps: 6_000 }, code);
    let out = w.quote(SWAP_IN);
    let min_out = out;
    assert_eq!(w.pay(SWAP_IN, 1, SEQ + 12, min_out), None);
    let (a, b) = (w.usdc(&w.recipients[0]), w.usdc(&w.recipients[1]));
    assert_eq!(a, out * 6_000 / 10_000);
    assert_eq!(b, out - a);
    assert!(a >= min_out * 6_000 / 10_000 && b >= min_out * 4_000 / 10_000);
    assert_eq!(w.usdc(&w.step), 0, "the splitter keeps nothing");
    w.assert_settled(out);
}

/// Every rejection pays no USDC and moves nothing, each for its own reason,
/// and leaves the approval's nonce unused: the same nonce then succeeds.
fn rejected_payments_pay_nothing(code: Code) {
    let w = world(FULL_PAY, code);
    let out = w.quote(SWAP_IN);
    let before = w.ledger();
    let router = MockRouterClient::new(&w.env, &w.router);
    // Below the approved minimum: the router refuses.
    assert_eq!(
        w.pay(SWAP_IN, 1, SEQ + 12, out + 1),
        failed_with(ROUTER_INSUFFICIENT_OUTPUT)
    );
    assert_eq!(w.ledger(), before);
    // Expired quote: the trigger refuses before any funds move.
    assert_eq!(w.pay(SWAP_IN, 1, SEQ, out), failed_with(EXPIRED));
    assert_eq!(w.ledger(), before);
    // Failed swap: the router's deadline check fails.
    router.set_skew(&301);
    assert_eq!(
        w.pay(SWAP_IN, 1, SEQ + 12, out),
        failed_with(ROUTER_DEADLINE_EXPIRED)
    );
    assert_eq!(w.ledger(), before);
    router.set_skew(&0);
    // The router reports enough but delivers less: the swapper's backstop.
    router.set_shortchange(&1);
    assert_eq!(
        w.pay(SWAP_IN, 1, SEQ + 12, out),
        failed_with(SWAPPER_INSUFFICIENT_OUTPUT)
    );
    assert_eq!(w.ledger(), before);
    router.set_shortchange(&0);
    // USDC payments made after a rejected or failed swap: 0.
    assert_eq!(w.usdc(&w.recipients[0]), 0);
    // None of the rejections consumed the approval.
    assert_eq!(w.pay(SWAP_IN, 1, SEQ + 12, out), None);
    assert_eq!(w.usdc(&w.recipients[0]), out);
}

fn a_replayed_approval_pays_once(code: Code) {
    let w = world(FULL_PAY, code);
    let out = w.quote(SWAP_IN);
    assert_eq!(w.pay(SWAP_IN, 1, SEQ + 12, out), None);
    let after_first = w.ledger();
    assert_eq!(w.pay(SWAP_IN, 1, SEQ + 12, out), failed_with(REPLAYED));
    assert_eq!(w.ledger(), after_first, "no second payment");
}

#[test]
fn full_amount_pay_native() {
    full_amount_pay(Code::Native);
}
#[test]
fn percentage_pay_native() {
    percentage_pay(Code::Native);
}
#[test]
fn fixed_pay_native() {
    fixed_pay(Code::Native);
}
#[test]
fn percentage_split_native() {
    percentage_split(Code::Native);
}
#[test]
fn rejected_payments_pay_nothing_native() {
    rejected_payments_pay_nothing(Code::Native);
}
#[test]
fn a_replayed_approval_pays_once_native() {
    a_replayed_approval_pays_once(Code::Native);
}

// --- Shipped bytes. Run explicitly; every file's hash is asserted: ----------
// PROTECTED_SWAP_WASM_DIR=<dir with the D1 deposit_trigger.wasm, paiflow_swapper.wasm>
// PROTECTED_SWAP_PAYER_WASM=<registered payer dcfc03ef…>
// PROTECTED_SWAP_SPLITTER_WASM=<registered splitter 589df78f…>
// cargo test -p payer --test protected-swap -- --ignored --nocapture

#[test]
#[ignore = "needs the shipped .wasm files (PROTECTED_SWAP_* paths)"]
fn full_amount_pay_shipped() {
    full_amount_pay(Code::Shipped);
}
#[test]
#[ignore = "needs the shipped .wasm files (PROTECTED_SWAP_* paths)"]
fn percentage_pay_shipped() {
    percentage_pay(Code::Shipped);
}
#[test]
#[ignore = "needs the shipped .wasm files (PROTECTED_SWAP_* paths)"]
fn fixed_pay_shipped() {
    fixed_pay(Code::Shipped);
}
#[test]
#[ignore = "needs the shipped .wasm files (PROTECTED_SWAP_* paths)"]
fn percentage_split_shipped() {
    percentage_split(Code::Shipped);
}
#[test]
#[ignore = "needs the shipped .wasm files (PROTECTED_SWAP_* paths)"]
fn rejected_payments_pay_nothing_shipped() {
    rejected_payments_pay_nothing(Code::Shipped);
}
#[test]
#[ignore = "needs the shipped .wasm files (PROTECTED_SWAP_* paths)"]
fn a_replayed_approval_pays_once_shipped() {
    a_replayed_approval_pays_once(Code::Shipped);
}

/// Regression on the shipped trigger: a plain Receive -> Pay `deposit` into the
/// registered payer behaves as before.
#[test]
#[ignore = "needs the shipped .wasm files (PROTECTED_SWAP_* paths)"]
fn plain_deposit_into_the_registered_payer_shipped() {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let admin = Address::generate(&env);
    let xlm = env.register(WideToken, ());
    let payer = wallet(&env, 7);
    WideTokenClient::new(&env, &xlm).mint(&payer, &PAYER_FUNDS);
    let trigger = Address::generate(&env);
    let pay = Address::generate(&env);
    let recipient = Address::generate(&env);
    let target = deposit_trigger::WorkflowTarget {
        address: pay.clone(),
        data: String::from_str(&env, ""),
    };
    register(
        &env,
        Code::Shipped,
        &trigger,
        "deposit_trigger",
        (admin.clone(), xlm.clone(), vec![&env, target]).into_val(&env),
    );
    register(
        &env,
        Code::Shipped,
        &pay,
        "payer",
        (
            admin,
            xlm.clone(),
            recipient.clone(),
            0i128,
            10_000u32,
            Vec::<payer::WorkflowTarget>::new(&env),
            trigger.clone(),
        )
            .into_val(&env),
    );
    env.host()
        .set_source_account(xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(
            xdr::Uint256([7; 32]),
        )))
        .unwrap();
    env.set_auths(&[xdr::SorobanAuthorizationEntry {
        credentials: xdr::SorobanCredentials::SourceAccount,
        root_invocation: (&MockAuthInvoke {
            contract: &trigger,
            fn_name: "deposit",
            args: (payer.clone(), 111i128).into_val(&env),
            sub_invokes: &[MockAuthInvoke {
                contract: &xlm,
                fn_name: "transfer",
                args: (payer.clone(), trigger.clone(), 111i128).into_val(&env),
                sub_invokes: &[],
            }],
        })
            .into(),
    }]);
    DepositTriggerClient::new(&env, &trigger).deposit(&payer, &111);
    let token = WideTokenClient::new(&env, &xlm);
    assert_eq!(token.balance(&recipient), 111);
    assert_eq!(token.balance(&payer), PAYER_FUNDS - 111);
    assert_eq!(token.balance(&trigger), 0);
    assert_eq!(token.balance(&pay), 0);
}
