import { HalChatLocalLLM } from "/resources/js/ai/LocalLLM.js?v=0.0.1B";
import { HalChatRAG } from "/resources/js/ai/HalChatRAG.js?v=0.0.1A";

let llm=null;

export class LocalLLMHalSM {
    static name = 'LocalLLM';
    static version = '0.0.2';
    static funcs = {
        "load": LocalLLMHalSM.load,
        "run": LocalLLMHalSM.run,
        "addEvent": LocalLLMHalSM.addEvent,
        "__init__": LocalLLMHalSM.__init__,
    }
    static clsses={};
    static events={
        "generate":[],
        "generate_stream":[],
        "load":[],
        "progressload":[],
    };

    static HCRAG=new HalChatRAG();

    static localLLM=new HalChatLocalLLM({wllamaModuleUrl: '/ai/wllama/esm/index.js',
      wasmPaths: {
        single: '/ai/wllama/esm/single-thread/wllama.wasm',
        multi:  '/ai/wllama/esm/multi-thread/wllama.wasm'
      },
      parallelDownloads: 4});

    static initializeVars() {
        return {
            "test":MainHalChatPlugins.jsValueToHalSMVar("1455")
        };
    }

    static async __init__(hsmc, args, vrs) {
        await LocalLLMHalSM.HCRAG.initEmbedder();

        return Module.HalSM.null;
    }

    static async load(hsmc, args, vrs) {
        var lArgs=Module._getSizeHalSMArray(args);
        if (lArgs<2) {return Module.HalSM.null;}

        const urlVar=Module._getVariableFromHalSMArray(args,1);

        if(Module._getTypeVariable(Module._getVariableFromHalSMArray(args,0))===Module.HalSM.HalSMVariableType.HalSMCModule&&Module._getTypeVariable(urlVar)===Module.HalSM.HalSMVariableType.str) {
            var n_ctx=1024;
            var n_batch=64;

            if(lArgs==4) {
                const ctxVar=Module._getVariableFromHalSMArray(args,2);
                const batchVar=Module._getVariableFromHalSMArray(args,3);

                if(Module._getTypeVariable(ctxVar)===Module.HalSM.HalSMVariableType.int&&Module._getTypeVariable(batchVar)===Module.HalSM.HalSMVariableType.int) {
                    n_ctx=Module._getLongIntFromValue(Module._getValueVariable(ctxVar));
                    n_batch=Module._getLongIntFromValue(Module._getValueVariable(batchVar));
                }
            }

            const url=CharArrayToString(Module._getStringFromValue(Module._getValueVariable(urlVar)));
            llm=LocalLLMHalSM.localLLM.load({ kind: 'url', url: url },
             { n_threads: 6, n_ctx: n_ctx, n_batch: n_batch, useCache: true, progress: (p)=>LocalLLMHalSM.runEvent("progressload",[p.pct]) });
            llm.then(()=>{
                LocalLLMHalSM.runEvent("load", []);
            });
        }
        return Module.HalSM.null;
    }

    static async run(hsmc, args, vrs) {
        var lArgs=Module._getSizeHalSMArray(args);

        if (lArgs<8) {return Module.HalSM.null;}

        const promptSystemVar=Module._getVariableFromHalSMArray(args,1);
        const promptVar=Module._getVariableFromHalSMArray(args,2);
        const temperatureVar=Module._getVariableFromHalSMArray(args,3);
        const top_kVar=Module._getVariableFromHalSMArray(args,4);
        const top_pVar=Module._getVariableFromHalSMArray(args,5);
        const max_new_tokensVar=Module._getVariableFromHalSMArray(args,6);
        const is_load_historyVar=Module._getVariableFromHalSMArray(args,7);

        var contextVar=null;
        if(lArgs===9) {
            contextVar=Module._getVariableFromHalSMArray(args,8);
            if(Module._getTypeVariable(contextVar)!==Module.HalSM.HalSMVariableType.HalSMArray) {
                contextVar=null;
            }
        }

        if(Module._getTypeVariable(Module._getVariableFromHalSMArray(args,0))===Module.HalSM.HalSMVariableType.HalSMCModule&&Module._getTypeVariable(promptSystemVar)===Module.HalSM.HalSMVariableType.str
        &&Module._getTypeVariable(promptVar)===Module.HalSM.HalSMVariableType.str&&Module._getTypeVariable(temperatureVar)===Module.HalSM.HalSMVariableType.double&&Module._getTypeVariable(top_kVar)===Module.HalSM.HalSMVariableType.int
        &&Module._getTypeVariable(top_pVar)===Module.HalSM.HalSMVariableType.double&&Module._getTypeVariable(max_new_tokensVar)===Module.HalSM.HalSMVariableType.int&&Module._getTypeVariable(is_load_historyVar)===Module.HalSM.HalSMVariableType.int) {
            var prompt=CharArrayToString(Module._getStringFromValue(Module._getValueVariable(promptVar)));
            var promptSystem=CharArrayToString(Module._getStringFromValue(Module._getValueVariable(promptSystemVar)));

            const temperature=parseFloat(CharArrayToString(Module._getDoubleFromValue(Module._getValueVariable(temperatureVar))));
            const top_k=Module._getLongIntFromValue(Module._getValueVariable(top_kVar));
            const top_p=parseFloat(CharArrayToString(Module._getDoubleFromValue(Module._getValueVariable(top_pVar))));
            const max_new_tokens=Module._getLongIntFromValue(Module._getValueVariable(max_new_tokensVar));

            const is_load_history=Module._getLongIntFromValue(Module._getValueVariable(is_load_historyVar))==1;
            


            const messages_ai=[
                { role: 'system', content: promptSystem },
            ];
            
            if(contextVar!==null) {
                const contextHSMArray=Module._getValueVariable(contextVar);
                const sizeContextHSMArray=Module._getSizeHalSMArray(contextHSMArray);
                const context=[];

                //Load Context
                for(var i=0;i<sizeContextHSMArray;i++) {
                    const ctxVar=Module._getVariableFromHalSMArray(contextHSMArray,i);
                    if(Module._getTypeVariable(ctxVar)!==Module.HalSM.HalSMVariableType.str) {
                        return Module.HalSM.null;
                    }

                    const ctx=CharArrayToString(Module._getStringFromValue(Module._getValueVariable(ctxVar)));
                    context.push(ctx);
                }

                if(context.length>0) {
                    await LocalLLMHalSM.HCRAG.initKnowledgeBase(context);
                    const relevantDocs = (await LocalLLMHalSM.HCRAG.search(prompt, 3)).filter(doc=>doc.similarity>0.6);
                    const fcontext = relevantDocs.map(doc => doc.text).join('\n\n');
                    console.log(fcontext);
                    messages_ai.push({role:'user',content:`Контекст: ${fcontext}`})
                }
            }


            console.log(prompt,promptSystem,temperature,top_k,top_p,max_new_tokens,is_load_history);

            await llm;


            if(is_load_history) {
                const maxCount=100;
                var hcmsgs=await new Promise((resolve)=>sendHCAPI("getMessages",{start:0,limit:maxCount,chatId:chatUid,postId:postId}).then((data)=>{
                    if (data['errorCode']==0&&data['messages'].length>0) {
                        const msgs=data['messages'];

                        var message,answerMsgText,i;
                        const password=localStorage.getItem(chatUid);

                        const newmsgs=[];

                        if (worker!==null) {
                            var maxC=parseInt((msgs.length+10-msgs.length%10)/10);
                            var j=0;
                            
                            worker.addEventListener("message",async function(e) {
                                for (var msg of e.data) {
                                    newmsgs.push(msg);
                                }
                                
                                if (j==maxC-1) {
                                    resolve(newmsgs);
                                } else {
                                    j+=1;
                                    worker.postMessage(JSON.stringify([msgs.slice(j*10,j*10+10),chatUid,isBot,password]));
                                }
                            });
                            worker.postMessage(JSON.stringify([msgs.slice(0,10),chatUid,isBot,password]));
                        } else {
                            for (var msg of msgs) {
                                var message=[],answerMsgText;
                                for (i=0;i<msg['message'].length;i+=2) {
                                    message.push(parseInt(msg['message'].slice(i,i+2),16));
                                }
                                message=new Uint8Array(message);
                                msg['msgText']=new TextDecoder().decode(he.decodeByHash(message,localStorage.getItem(chatUid)+msg['encryptId'],10));
                                if (msg['answerMsg']!=-1&&msg['answerMsgTextEncoded']==true&&!isBot) {
                                    answerMsgText=[];
                                    for (i=0;i<msg['answerMsgText'].length;i+=2) {
                                        answerMsgText.push(parseInt(msg['answerMsgText'].slice(i,i+2),16));
                                    }
                                    answerMsgText=new Uint8Array(answerMsgText);
                                    msg['answerMsgText']=new TextDecoder().decode(he.decodeByHash(answerMsgText,password+msg['answerMsgEncryptId'],10));
                                }
                                
                                newmsgs.push(msg);
                            }
                            
                            resolve(newmsgs)
                        }
                    } else {
                        resolve([]);
                    }
                }));

                if(hcmsgs.length===0) {
                    messages_ai.push({ role: 'user',   content: prompt });
                }

                hcmsgs=hcmsgs.reverse();

                for(const hcmsg of hcmsgs) {
                    const dataBot=hcmsg['dataBot'].length<5?{}:JSON.parse(hcmsg['dataBot']);
                    
                    var isBot=false;

                    if('plugins' in dataBot) {
                        const plugins=dataBot['plugins'];
                        if('LocalBotMsg' in plugins) {
                            isBot=true;
                        }

                        if("LocalLLM" in plugins) {
                            if(plugins['LocalLLM']==="ignore") {
                                continue;
                            }
                        }
                    }

                    if(isBot) {
                        messages_ai.push({role:'assistant',content:hcmsg['msgText']});
                    } else {
                        messages_ai.push({role:'user',content:hcmsg['msgText']})
                    }
                }
            } else {
                messages_ai.push({ role: 'user',   content: prompt });
            }

            var lastCh="";

            //"<|im_end|>", "</s>", "<|endoftext|>"
            for await (const ch of LocalLLMHalSM.localLLM.generateChatStream(messages_ai, { maxNewTokens: max_new_tokens, stop: [], temperature: temperature, top_k: top_k, top_p: top_p })) {
                const t=ch.text.replace("—","-");
                LocalLLMHalSM.runEvent("generate_stream", [t]);
                lastCh=t;
            }

            LocalLLMHalSM.runEvent("generate", [lastCh]);

            return MainHalChatPlugins.jsValueToHalSMVar(lastCh);
        }

        
        return Module.HalSM.null;
    }

    static addEvent(hsmc, args, vrs) {
        var lArgs=Module._getSizeHalSMArray(args);
        if (lArgs!=3) {return Module.HalSM.null;}

        const nameVar=Module._getVariableFromHalSMArray(args,1);
        const funcVar=Module._getVariableFromHalSMArray(args,2);

        if(Module._getTypeVariable(Module._getVariableFromHalSMArray(args,0))===Module.HalSM.HalSMVariableType.HalSMCModule&&Module._getTypeVariable(nameVar)===Module.HalSM.HalSMVariableType.str&&Module._getTypeVariable(funcVar)===Module.HalSM.HalSMVariableType.HalSMLocalFunction) {
            const name=CharArrayToString(Module._getStringFromValue(Module._getValueVariable(nameVar)));
            const funcVal=Module._getValueVariable(funcVar);

            if(Object.keys(LocalLLMHalSM.events).indexOf(name)!==-1) {
                LocalLLMHalSM.events[name].push(funcVal);
            }
        }
    }
    

    static runEvent(name, args) {
        if(Object.keys(LocalLLMHalSM.events).indexOf(name)!==-1) {
            const hsmargs=MainHalChatPlugins.getHalSMArguments(args);
            for(const funcVal of LocalLLMHalSM.events[name]) {
                console.log("runEvent: "+name);
                Module._runLocalFunction(funcVal, hsmargs, Module.HalSM.nulldict);
            }
        }
    }
}