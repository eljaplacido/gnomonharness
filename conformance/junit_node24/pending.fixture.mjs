import {describe,it} from "node:test";
import assert from "node:assert/strict";
const head=process.env.SIDE==="head", nested=process.env.SHAPE==="nested";
const mode=process.env.MODE ?? "mixed";
function suite() {
 if(mode==="only") { it.todo("only pending",()=>assert.fail("pending issue")); return; }
 it("steady",()=>{});
 it("fix",()=>assert.equal(head || mode==="preserve",true,"real regression"));
 it("pending failure", {todo:true},()=>assert.fail("pending issue\nwith details \u{1f680}"));
 it("pending passes", {todo:"pending investigation"},()=>{});
 it("future", {todo:"future"},()=> assert.equal(head,true,"was pending"));
 it("later promoted", {todo:!head},()=> assert.equal(head,true,"not yet required"));
 it.skip("ordinary skipped",()=>{});
}
if(nested)describe("outer",()=>{describe("inner", suite); if(mode!=="only")it("other",()=>{});});else suite();
