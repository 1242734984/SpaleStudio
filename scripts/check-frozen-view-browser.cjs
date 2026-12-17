/* A reset leaves xterm without a row height until its next frame. A scroll that lands in that gap used to divide by
 * zero: the view then showed line NaN, every draw threw "reading 'loadCell'", the tile looked frozen and each throw
 * raised "An application error occurred". Saved history is put back through exactly such a reset. */
module.exports = async ({client,check,until,delay,results,mountLoadingSession,screenshot}) => {
  await mountLoadingSession('frozen-view',{},'');
  await client.evaluate(String.raw`(()=>{const f=__fixture;f.core=()=>f.term()._core;
    f.element=()=>f.term().element.querySelector('.xterm-viewport');
    f.drawn=()=>{const b=f.term().buffer.active;return Number.isFinite(b.viewportY)?b.getLine(b.viewportY)?.translateToString(true)??'':'';};
    f.whole=()=>Number.isFinite(f.core().buffer.ydisp)&&f.term().buffer.active.viewportY===f.term().buffer.active.baseY;
    f.gap=async(event)=>{const t=f.term(),v=f.element();f.gapRow=null;
      await new Promise(r=>t.write('\x1bc'+Array.from({length:120},(_,i)=>'Restored row '+i+'\r\n').join(''),r));
      f.gapRow=f.core().viewport._currentRowHeight;
      if(event==='scroll')v.dispatchEvent(new Event('scroll'));else t.element.querySelector('.xterm-screen').dispatchEvent(new WheelEvent('wheel',{deltaY:-400,bubbles:true,cancelable:true}));
      await f.frames();await f.frames();};
    f.output(Array.from({length:160},(_,i)=>'Saved row '+i+'\r\n').join(''));return f.frames();})()`);
  await until('__fixture.term().buffer.active.baseY>100','rows');
  await delay(300);
  const errors = results.errors.length;
  for (const event of ['scroll','wheel']) {
    await client.evaluate(`__fixture.gap(${JSON.stringify(event)})`); await delay(120);
    await check(`a ${event} right after a reset lands while the rows have no height`,'__fixture.gapRow===0');
    await check(`a ${event} right after a reset leaves the view on a real line`,'__fixture.whole()&&__fixture.drawn().startsWith("Restored row")');
  }
  await client.evaluate(String.raw`__fixture.output('typed after the reset\r\n');__fixture.frames()`); await delay(120);
  await check('new output is still followed after it','__fixture.whole()&&__fixture.buffer().includes("typed after the reset")');
  const point = await client.evaluate('(()=>{const r=__fixture.term().element.getBoundingClientRect();return{x:r.left+50,y:r.top+80};})()');
  await client.call('Input.dispatchMouseEvent',{type:'mouseWheel',...point,deltaX:0,deltaY:-400}); await delay(200);
  await check('the first wheel after it still scrolls back','__fixture.term().buffer.active.viewportY<__fixture.term().buffer.active.baseY');
  await client.evaluate('__fixture.term().scrollToBottom();__fixture.frames()');

  // The real path: the archive is read and put back while the view's own scroll is still on its way.
  for (let round=0; round<3; round++) {
    await client.evaluate(String.raw`(async()=>{const f=__fixture,h=await import('/lib/terminal-history.ts'),t=f.term(),write=t.write.bind(t);f.resets=0;
      t.write=(data,done)=>typeof data==='string'&&data.startsWith('\x1bc')?write(data,()=>{f.resets++;f.gapRow=f.core().viewport._currentRowHeight;f.element().dispatchEvent(new Event('scroll'));done?.();}):write(data,done);
      try{h.registerTerminalArchive(f.session.id,f.session.id+'-archive');await h.restoreTerminalHistory(f.session.id,t,1000,()=>{});}finally{delete t.write;}
      await f.frames();await f.frames();})()`); await delay(120);
    await check(`saved history ${round} comes back through a reset with a scroll in the gap`,'__fixture.resets===1&&__fixture.gapRow===0');
    await check(`the view is whole after saved history ${round}`,'__fixture.whole()&&__fixture.drawn().length>0');
  }

  // A view that is broken already comes back by itself.
  await client.evaluate('(()=>{const f=__fixture;f.core().buffer.ydisp=NaN;f.element().dispatchEvent(new Event("scroll"));return f.frames();})()'); await delay(120);
  await check('a view already on line NaN goes back to its end','__fixture.whole()&&__fixture.drawn().length>0');
  await screenshot('frozen-view');
  await check('nothing was thrown while drawing',JSON.stringify(results.errors.length===errors));
  results.pass=true;
};
