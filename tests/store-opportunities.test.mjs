import assert from "node:assert/strict";
import { test } from "node:test";
import { buildStoreIdeas, storePurchaseCeiling } from "../lib/store-opportunities.ts";

const eyelet = {id:"MLB100001",title:"Ilhós Nº 54 Baxmann (1000 unidades)",status:"active",stock:7,cost:22.40};
const wire = {id:"MLB100002",title:"Kit 2 Arames Encapados nº 22",status:"active",stock:2,cost:7.92};
const row = (item, orderId, units=1) => ({itemId:item.id,orderId,units});

test("só propõe testes com pedidos distintos e estoque ativo da loja", () => {
  assert.deepEqual(buildStoreIdeas([eyelet],[row(eyelet,"a",100),row(eyelet,"a")]), []);
  assert.deepEqual(buildStoreIdeas([{...eyelet,stock:0}],[row(eyelet,"a"),row(eyelet,"b")]), []);
  assert.deepEqual(buildStoreIdeas([{...eyelet,status:"paused"}],[row(eyelet,"a"),row(eyelet,"b")]), []);
  const [a,b]=buildStoreIdeas([eyelet,wire],[
    row(eyelet,"a",2),row(eyelet,"b"),row(eyelet,"b"),
    row(wire,"a"),row(wire,"c"),row({id:"foreign"},"b",100),
  ]);
  assert.equal(a.kind,"EYELET");
  assert.equal(a.search,"matriz para ilhós nº 54");
  assert.equal(a.orderCount,2);
  assert.equal(a.soldUnits,4);
  assert.equal(a.baseCost,22.40);
  assert.equal(b.kind,"FLORAL");
});

test("não recomenda um complemento já anunciado ou dobrar um pacote existente por padrão", () => {
  const matrix={...eyelet,id:"MLB100003",title:"Kit Ilhós nº 54 Baxmann com matriz",stock:0};
  assert.deepEqual(buildStoreIdeas([eyelet,matrix],[row(eyelet,"a"),row(eyelet,"b")]), []);
  const bundle={...wire,title:"200 bases para chaveiro"};
  const packed={...bundle,title:"Kit 200 bases para chaveiro"};
  assert.deepEqual(buildStoreIdeas([packed],[row(packed,"a"),row(packed,"b")]), []);
});

test("teto requer números do novo kit e não trata lacunas como zero", () => {
  const inputs={price:59.90,fee:12.50,shipping:7.00,tax:4,operating:1,margin:20,baseCost:20};
  assert.deepEqual(storePurchaseCeiling(inputs),{viable:true,total:25.02,remaining:5.02});
  assert.equal(storePurchaseCeiling({...inputs,shipping:null}),null);
  assert.equal(storePurchaseCeiling({...inputs,tax:null}),null);
  assert.equal(storePurchaseCeiling({...inputs,fee:0.004}),null);
  assert.equal(storePurchaseCeiling({...inputs,shipping:0,tax:0}).total,34.42);
  assert.equal(storePurchaseCeiling({...inputs,fee:59}).viable,false);
  assert.equal(storePurchaseCeiling({...inputs,baseCost:null}).remaining,null);
});
