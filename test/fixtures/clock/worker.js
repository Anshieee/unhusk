onmessage = () => { for (const end = Date.now() + 200; Date.now() < end; ); postMessage("Counted"); };
