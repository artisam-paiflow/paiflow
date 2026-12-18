//! End-to-end protected swap: Receive XLM -> Swap -> Pay (or Split) USDC with
//! the real trigger, swapper and payer/splitter contracts (Sprint 2 D1, #1279).
//! The payer authorizes as the transaction's source account, exactly as a
//! wallet signs; every other authorization is the real invoker or
//! pre-authorization path, nothing is mocked. The guest variant (ignored)
//! runs the same flows against the shipped `.wasm` files.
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

/// What the next step after the swapper is.
#[derive(Clone, Copy)]
enum Step {
    /// Pay with `percentage_bps` (10_000 = the full amount) or a fixed `amount`.
    Pay { percentage_bps: u32, amount: i128 },
    /// A percentage Split over two recipients.
    Split { first_bps: u32 },
}

/// Which bytes run: the crates compiled into this test, or the shipped files.
#[derive(Clone, Copy, PartialEq)]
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

/// The shipped file for `name`: `$PROTECTED_SWAP_WASM_DIR/<name>.wasm`, or for
/// the payer `$PROTECTED_SWAP_PAYER_WASM`, which must be the registered build.
fn shipped(name: &str) -> std::vec::Vec<u8> {
    let path = if name == "payer" {
        std::env::var("PROTECTED_SWAP_PAYER_WASM").expect("PROTECTED_SWAP_PAYER_WASM")
    } else {
        format!(
            "{}/{name}.wasm",
            std::env::var("PROTECTED_SWAP_WASM_DIR").expect("PROTECTED_SWAP_WASM_DIR")
        )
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

/// The registered PAYER build every factory deployment uses.
const REGISTERED_PAYER: &str = "dcfc03ef0b4f608148313059c531e034ae43d3c2b6ae6149f9766e341c887318";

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
            if name == "payer" {
                assert_eq!(
                    sha256_hex(env, &bytes),
                    REGISTERED_PAYER,
                    "registered payer build"
                );
            }
            std::println!("{name}.wasm sha256 {}", sha256_hex(env, &bytes));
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
    let target = |address: &Address| deposit_trigger::WorkflowTarget {
        address: address.clone(),
        data: String::from_str(&env, ""),
    };

    let trigger_args: Vec<Val> =
        (admin.clone(), xlm.clone(), vec![&env, target(&swapper)]).into_val(&env);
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
            // The splitter is not part of the shipped-bytes set (#1279).
            register(&env, Code::Native, &step_addr, "paiflow_splitter", args);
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
    /// Signs and submits one protected swap; `true` if it succeeded.
    fn pay(&self, amount: i128, n: u8, expires: u32, min_out: i128) -> bool {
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
            .is_ok()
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
    /// No contract in the flow keeps any funds.
    fn assert_nothing_held(&self) {
        assert_eq!(self.xlm(&self.trigger), 0, "trigger XLM");
        assert_eq!(self.xlm(&self.swapper), 0, "swapper XLM");
        assert_eq!(self.usdc(&self.swapper), 0, "swapper USDC");
    }
}

fn full_amount_pay_meets_the_approved_minimum(code: Code) {
    let w = world(
        Step::Pay {
            percentage_bps: 10_000,
            amount: 0,
        },
        code,
    );
    let out = w.quote(SWAP_IN);
    let min_out = out - 1_000;
    assert!(w.pay(SWAP_IN, 1, SEQ + 12, min_out));
    let received = w.usdc(&w.recipients[0]);
    assert_eq!(
        received, out,
        "the recipient receives the whole swap output"
    );
    assert!(received >= min_out, "never less than the approved minimum");
    assert_eq!(w.xlm(&w.payer), PAYER_FUNDS - SWAP_IN);
    assert_eq!(w.usdc(&w.step), 0, "the payer contract keeps nothing");
    assert_nothing_and_balanced(&w, out);
}

fn assert_nothing_and_balanced(w: &World, out: i128) {
    w.assert_nothing_held();
    assert_eq!(w.xlm(&w.pair), RESERVE + SWAP_IN);
    assert_eq!(w.usdc(&w.pair), RESERVE - out);
}

fn rejected_payments_pay_nothing(code: Code) {
    let w = world(
        Step::Pay {
            percentage_bps: 10_000,
            amount: 0,
        },
        code,
    );
    let out = w.quote(SWAP_IN);
    let before = w.ledger();
    // Below the approved minimum: the router refuses (507).
    assert!(!w.pay(SWAP_IN, 1, SEQ + 12, out + 1), "below minimum");
    assert_eq!(w.ledger(), before);
    // Expired quote.
    assert!(!w.pay(SWAP_IN, 2, SEQ, out / 2), "expired");
    assert_eq!(w.ledger(), before);
    // Failed swap: the router's deadline check fails.
    MockRouterClient::new(&w.env, &w.router).set_skew(&301);
    assert!(!w.pay(SWAP_IN, 3, SEQ + 12, out / 2), "failed swap");
    assert_eq!(w.ledger(), before);
    MockRouterClient::new(&w.env, &w.router).set_skew(&0);
    // A router that reports enough but delivers less: the swapper's balance
    // backstop refuses.
    MockRouterClient::new(&w.env, &w.router).set_shortchange(&1);
    assert!(!w.pay(SWAP_IN, 4, SEQ + 12, out), "short delivery");
    assert_eq!(w.ledger(), before);
    assert_eq!(
        w.usdc(&w.recipients[0]),
        0,
        "no USDC paid after a rejected swap"
    );
    w.assert_nothing_held();
}

fn a_replayed_approval_pays_once(code: Code) {
    let w = world(
        Step::Pay {
            percentage_bps: 10_000,
            amount: 0,
        },
        code,
    );
    let out = w.quote(SWAP_IN);
    assert!(w.pay(SWAP_IN, 1, SEQ + 12, out / 2));
    let after_first = w.ledger();
    assert!(!w.pay(SWAP_IN, 1, SEQ + 12, out / 2), "replay");
    assert_eq!(w.ledger(), after_first, "no second payment");
}

#[test]
fn full_amount_pay_meets_the_approved_minimum_native() {
    full_amount_pay_meets_the_approved_minimum(Code::Native);
}

#[test]
fn rejected_payments_pay_nothing_native() {
    rejected_payments_pay_nothing(Code::Native);
}

#[test]
fn a_replayed_approval_pays_once_native() {
    a_replayed_approval_pays_once(Code::Native);
}

#[test]
fn percentage_pay_receives_at_least_its_share_of_the_minimum() {
    let w = world(
        Step::Pay {
            percentage_bps: 2_500,
            amount: 0,
        },
        Code::Native,
    );
    let min_out = w.quote(SWAP_IN) - 1_000;
    assert!(w.pay(SWAP_IN, 1, SEQ + 12, min_out));
    assert!(w.usdc(&w.recipients[0]) >= min_out * 2_500 / 10_000);
    w.assert_nothing_held();
}

#[test]
fn fixed_pay_receives_at_least_min_of_fixed_and_the_minimum() {
    for fixed in [3 * U, 50 * U] {
        let w = world(
            Step::Pay {
                percentage_bps: 0,
                amount: fixed,
            },
            Code::Native,
        );
        let min_out = w.quote(SWAP_IN) - 1_000;
        assert!(w.pay(SWAP_IN, 1, SEQ + 12, min_out));
        assert!(
            w.usdc(&w.recipients[0]) >= fixed.min(min_out),
            "fixed = {fixed}"
        );
        w.assert_nothing_held();
    }
}

#[test]
fn percentage_split_gives_each_recipient_at_least_its_share() {
    let w = world(Step::Split { first_bps: 6_000 }, Code::Native);
    let out = w.quote(SWAP_IN);
    let min_out = out - 1_000;
    assert!(w.pay(SWAP_IN, 1, SEQ + 12, min_out));
    let (a, b) = (w.usdc(&w.recipients[0]), w.usdc(&w.recipients[1]));
    assert!(a >= min_out * 6_000 / 10_000);
    assert!(b >= min_out * 4_000 / 10_000);
    assert_eq!(a + b, out, "the whole output is split");
    w.assert_nothing_held();
}

// --- Shipped bytes. Run explicitly with the release files: ------------------
// PROTECTED_SWAP_WASM_DIR=<dir with deposit_trigger.wasm, paiflow_swapper.wasm>
// PROTECTED_SWAP_PAYER_WASM=<registered payer dcfc03ef…>
// cargo test -p payer --test protected-swap -- --ignored --nocapture

#[test]
#[ignore = "needs the release .wasm files (PROTECTED_SWAP_WASM_DIR, PROTECTED_SWAP_PAYER_WASM)"]
fn shipped_full_amount_pay_meets_the_approved_minimum() {
    full_amount_pay_meets_the_approved_minimum(Code::Shipped);
}

#[test]
#[ignore = "needs the release .wasm files (PROTECTED_SWAP_WASM_DIR, PROTECTED_SWAP_PAYER_WASM)"]
fn shipped_rejected_payments_pay_nothing() {
    rejected_payments_pay_nothing(Code::Shipped);
}

#[test]
#[ignore = "needs the release .wasm files (PROTECTED_SWAP_WASM_DIR, PROTECTED_SWAP_PAYER_WASM)"]
fn shipped_a_replayed_approval_pays_once() {
    a_replayed_approval_pays_once(Code::Shipped);
}

/// Regression on the shipped trigger: a plain Receive -> Pay `deposit` into the
/// registered payer behaves as before.
#[test]
#[ignore = "needs the release .wasm files (PROTECTED_SWAP_WASM_DIR, PROTECTED_SWAP_PAYER_WASM)"]
fn shipped_trigger_plain_deposit_into_the_registered_payer() {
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
    assert_eq!(WideTokenClient::new(&env, &xlm).balance(&recipient), 111);
    assert_eq!(WideTokenClient::new(&env, &xlm).balance(&trigger), 0);
}
