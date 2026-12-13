from pathlib import Path
p=Path('/mnt/data/ultra_edit/public/index.html')
s=p.read_text(encoding='utf-8')
# Add payment choice styling before closing style
css='''\n/* ULTRA payment method cards */\n.payment-choices{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:8px 0 12px}\n.payment-choice{position:relative;display:flex;flex-direction:column;gap:7px;min-height:112px;padding:14px;border:1px solid #25464e;border-radius:13px;background:linear-gradient(145deg,#0c1c22,#081318);color:#eaffff;text-align:left;cursor:pointer;transition:.22s ease;overflow:hidden}\n.payment-choice:hover{border-color:#28cbd8;transform:translateY(-2px);box-shadow:0 10px 28px #20d4df16}\n.payment-choice.active{border-color:var(--cyan);background:linear-gradient(145deg,#10323a,#0a1b21);box-shadow:inset 0 0 0 1px #24d4df33,0 0 24px #24d4df17}\n.payment-choice .pay-icon{width:31px;height:31px;display:grid;place-items:center;border-radius:9px;background:#16323a;color:var(--cyan);font-size:16px;font-weight:900}\n.payment-choice strong{font-size:11px;letter-spacing:.3px}.payment-choice small{font-size:9px;line-height:1.5;color:#86a6ad}.payment-choice .pay-check{position:absolute;right:11px;top:11px;width:17px;height:17px;border:1px solid #41616a;border-radius:50%;display:grid;place-items:center;font-size:10px;color:transparent}\n.payment-choice.active .pay-check{background:var(--cyan);border-color:var(--cyan);color:#041216}\n.payment-balance-note{padding:10px 12px;border:1px solid #24434a;border-radius:10px;background:#091a20;color:#8eabb1;font-size:10px;line-height:1.6;margin:0 0 13px}.payment-balance-note b{color:#eaffff}\n@media(max-width:700px){.payment-choices{gap:8px}.payment-choice{padding:11px;min-height:105px}}\n'''
s=s.replace('</style></head>',css+'</style></head>',1)
old='<div class="nav-actions"><button class="icon-btn" onclick="openCart()" aria-label="Open cart">⌑<span class="cart-count" id="cartCount">0</span></button><a class="btn btn-outline" href="/customer/login" style="text-decoration:none;display:inline-flex;align-items:center;justify-content:center">MY ACCOUNT</a><button class="btn btn-outline" onclick="openCustomerDashboard()">DASHBOARD</button><button class="btn" onclick="document.querySelector(\'#products\').scrollIntoView({behavior:\'smooth\'})">EXPLORE STORE ↗</button><button class="icon-btn mobile-toggle" onclick="$(\'navlinks\').classList.toggle(\'open\')" aria-label="Menu">☰</button></div>'
new='<div class="nav-actions"><button class="icon-btn" onclick="openCart()" aria-label="Open cart">⌑<span class="cart-count" id="cartCount">0</span></button><button class="btn btn-outline" id="accountNavBtn" onclick="openAccount()">LOGIN</button><button class="btn" onclick="document.querySelector(\'#products\').scrollIntoView({behavior:\'smooth\'})">EXPLORE STORE ↗</button><button class="icon-btn mobile-toggle" onclick="$(\'navlinks\').classList.toggle(\'open\')" aria-label="Menu">☰</button></div>'
assert old in s
s=s.replace(old,new)
# Replace select controls with visual cards
oldq='<label class="field">PAYMENT METHOD *<select id="quickPaymentMethod"><option value="ltc">LITECOIN (LTC)</option><option value="balance">ULTRA STORE BALANCE</option></select></label>'
newq='''<div class="field">PAYMENT METHOD *</div><div class="payment-choices"><button type="button" class="payment-choice active" id="quickPayLtc" onclick="selectPayment('quick','ltc')"><span class="pay-check">✓</span><span class="pay-icon">Ł</span><strong>LITECOIN</strong><small>Pay securely with LTC</small></button><button type="button" class="payment-choice" id="quickPayBalance" onclick="selectPayment('quick','balance')"><span class="pay-check">✓</span><span class="pay-icon">$</span><strong>STORE BALANCE</strong><small id="quickBalanceLabel">Sign in to view balance</small></button></div><div class="payment-balance-note" id="quickPaymentNote">Pay with Litecoin. The exact amount will be shown on the next step.</div>'''
assert oldq in s
s=s.replace(oldq,newq)
oldc='<label class="field">PAYMENT METHOD *<select id="cartPaymentMethod"><option value="ltc">LITECOIN (LTC)</option><option value="balance">ULTRA STORE BALANCE</option></select></label>'
newc='''<div class="field">PAYMENT METHOD *</div><div class="payment-choices"><button type="button" class="payment-choice active" id="cartPayLtc" onclick="selectPayment('cart','ltc')"><span class="pay-check">✓</span><span class="pay-icon">Ł</span><strong>LITECOIN</strong><small>Pay securely with LTC</small></button><button type="button" class="payment-choice" id="cartPayBalance" onclick="selectPayment('cart','balance')"><span class="pay-check">✓</span><span class="pay-icon">$</span><strong>STORE BALANCE</strong><small id="cartBalanceLabel">Sign in to view balance</small></button></div><div class="payment-balance-note" id="cartPaymentNote">Pay with Litecoin. The exact amount will be shown on the next step.</div>'''
assert oldc in s
s=s.replace(oldc,newc)
# Remove customer dashboard iframe modal entirely
import re
s=re.sub(r'\n<div class="overlay" id="customerDashboardModal".*?</div></div></div>', '', s, count=1)
# Introduce state
s=s.replace("let products=[],cart=[],activeOrder=null,pollTimer=null,activeCategory='all',storeSettings={};", "let products=[],cart=[],activeOrder=null,pollTimer=null,activeCategory='all',storeSettings={},customerSession=null,paymentChoice={quick:'ltc',cart:'ltc'};")
# replace dashboard fn with payment selection and auth state functions
s=s.replace("function openCustomerDashboard(){ $('customerDashboardFrame').src='/customer/login?embed=1';$('customerDashboardModal').classList.add('show') }", """function setAccountNav(signedIn){customerSession=signedIn||null;const b=$('accountNavBtn');if(b)b.textContent=signedIn?'MY ACCOUNT':'LOGIN';}
function cartSubtotal(){return cart.reduce((sum,x)=>{const p=products.find(y=>y.id===x.id);const o=p&&(p.options||[])[x.optionIndex];return sum+(p?Number(o?.price||p.price)*x.qty:0)},0)}
function selectPayment(scope,method){
  paymentChoice[scope]=method;
  if(method==='balance'&&!customerSession){openAccount();toast('Sign in to use your Store Balance.');}
  updatePaymentCards(scope);
}
function updatePaymentCards(scope){
  const isQuick=scope==='quick',prefix=isQuick?'quick':'cart',amount=isQuick?(cart[0]?(Number((products.find(p=>p.id===cart[0].id)?.options||[])[cart[0].optionIndex]?.price||products.find(p=>p.id===cart[0].id)?.price||0)):0):cartSubtotal();
  const method=paymentChoice[scope]||'ltc';
  $(prefix+'PayLtc').classList.toggle('active',method==='ltc');$(prefix+'PayBalance').classList.toggle('active',method==='balance');
  const balance=Number(customerSession?.balanceUsd||0),label=$(prefix+'BalanceLabel'),note=$(prefix+'PaymentNote');
  label.textContent=customerSession?`Available: ${money(balance)}`:'Sign in to view balance';
  if(method==='balance'){
    note.innerHTML=customerSession?`Available balance: <b>${money(balance)}</b> · Order total: <b>${money(amount)}</b> · ${balance>=amount?'Your balance covers this order.':'Insufficient balance for this order.'}`:'Sign in to your ULTRA account first. Your available balance and order total will appear here.';
  }else note.innerHTML=`Litecoin payment · Order total: <b>${money(amount)}</b>. The exact LTC amount appears after you continue.`;
}
async function refreshCustomerSession(){try{const r=await fetch('/api/customer/me');if(r.ok){const d=await r.json();setAccountNav(d);if($('checkoutEmail'))$('checkoutEmail').value=d.email;if($('quickEmail'))$('quickEmail').value=d.email;}else setAccountNav(null)}catch{setAccountNav(null)}updatePaymentCards('quick');updatePaymentCards('cart')}""")
# Open cart / buy now update card values
s=s.replace("function openCart(){renderCart();$('cartModal').classList.add('show')}", "function openCart(){renderCart();updatePaymentCards('cart');$('cartModal').classList.add('show')}")
s=s.replace("$('quickCheckoutModal').classList.add('show');setTimeout(()=>$('quickDiscordId').focus(),150)", "updatePaymentCards('quick');$('quickCheckoutModal').classList.add('show');setTimeout(()=>$('quickDiscordId').focus(),150)")
# submit use paymentChoice
s=s.replace("await createOrder(email,discordId,'',$('quickPaymentMethod').value)", "await createOrder(email,discordId,'',paymentChoice.quick||'ltc')")
s=s.replace("await createOrder(email,discordId,coupon,$('cartPaymentMethod').value)", "await createOrder(email,discordId,coupon,paymentChoice.cart||'ltc')")
# openAccount and verified state
s=s.replace("try{const r=await fetch('/api/customer/me');if(r.ok){const d=await r.json();showAccountBalance(d)}}catch{}", "try{const r=await fetch('/api/customer/me');if(r.ok){const d=await r.json();showAccountBalance(d)}else{$('accountEmail').focus()}}catch{}")
s=s.replace("if(!r.ok)throw Error(d.error);showAccountBalance(d)}\n catch(e)", "if(!r.ok)throw Error(d.error);showAccountBalance(d);setAccountNav(d);updatePaymentCards('quick');updatePaymentCards('cart')}\n catch(e)")
s=s.replace("function showAccountBalance(d){\n if($('checkoutEmail'))", "function showAccountBalance(d){\n setAccountNav(d);\n if($('checkoutEmail'))")
s=s.replace("async function customerLogout(){await fetch('/api/customer/logout',{method:'POST'});$('accountBalance').classList.add('hidden');$('accountStepEmail').classList.remove('hidden')}", "async function customerLogout(){await fetch('/api/customer/logout',{method:'POST'});setAccountNav(null);customerSession=null;$('accountBalance').classList.add('hidden');$('accountStepEmail').classList.remove('hidden');$('accountEmail').value='';updatePaymentCards('quick');updatePaymentCards('cart')}")
# refresh session on initial load
s=s.replace("load();\n\nasync function openAccount()", "load();refreshCustomerSession();\n\nasync function openAccount()")
p.write_text(s,encoding='utf-8')
