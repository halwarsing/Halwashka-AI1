import { pipeline } from 'https://halchat.halwarsing.net/resources/js/ai/transformers.js';

/*
HalChatRAG - библиотека для быстрого доступа ИИ к релевантным внешним данным, на которых модель не обучалась.
*/

export class HalChatRAG {
    constructor() {
        this.embedder=null;
        this.embeddings=[];
    }

    async initKnowledgeBase(files) {
        const docs = [];
        for (const file of files) {
            const resj = await fetch(`https://haldrive.halwarsing.net/file/`+file+`?isJson=1`,{
                method: 'GET',
                mode:'cors',
                credentials: 'include',
            });

            if (!resj.ok) {
                throw new Error(`Ошибка загрузки модели: HTTP ${resj.status}`);
            }

            const jsonData=await resj.json();
            if(jsonData['errorCode']!==0) {
                throw new Error(`Ошибка загрузки модели: HD ${jsonData.errorCode}:${jsonData.error}`);
            }

            const response=await fetch(jsonData['url'],{
                method:'GET',
                credentials:'omit'
            });

            const jdata = await response.json();

            if("data" in jdata) {
                const l=jdata.data.length;
                for(var i=0;i<l;i++) {
                    const text=jdata.data[i];
                    docs.push({ id: file+";"+i, text });
                }
            }
        }

        for (const doc of docs) {
            const embedding = await this.embedText(doc.text);
            this.embeddings.push({ ...doc, embedding });
        }
    }

    async initEmbedder() {
        this.embedder = await pipeline('feature-extraction', 'Xenova/all-mpnet-base-v2');
    }

    async embedText(text) {
        if (!this.embedder) await this.initEmbedder();
        const output = await this.embedder(text, { pooling: 'mean', normalize: true });
        return output.data;
    }

    async search(query, topK = 3) {
        const queryEmbedding = await this.embedText(query); 
        const similarities = this.embeddings.map((doc) => {
            const dot = queryEmbedding.reduce((sum, val, i) => sum + val * doc.embedding[i], 0);
            const norm1 = Math.sqrt(queryEmbedding.reduce((sum, val) => sum + val * val, 0));
            const norm2 = Math.sqrt(doc.embedding.reduce((sum, val) => sum + val * val, 0));
            return {
            id: doc.id,
            text: doc.text,
            similarity: dot / (norm1 * norm2)
            };
        });
        return similarities
            .sort((a, b) => b.similarity - a.similarity)
            .filter(doc => doc.similarity > 0.6) // порог
            .slice(0, topK);
    }
}








/*async function start() {
    const rag=new HalChatRAG();
    await rag.initEmbedder();
    await rag.initKnowledgeBase(["BhW0JUn6SVR0DSfAUNkIAR6vVntebQrSgpSec2jSPq4VDYnclHpVvRmvEjPMfqPSgkbZA8H2l7xQ0Imu7KKZaBG1CAIt5OmTPp3W",
        "UUbhuFA9YNbcPZwhlE7oYWk17e4ihaet2bg8UDFrq4KvsUTcxxUewIc7SU3csppAE4Y9mk0n7dm4tRlBdqiPG32Iizj1tfZIJvEc",
        "j85oJzQ9neEFOxjqM8Es3lBHCjFWMcH3EQ1iwk7LyaQuKlNt4FFmWddCzy22b9gO41d0Mw4yirhvQ7XRAU4Wp23Qe9i92SDbNq66",
        "KzYyyrxk7yfoYMY1a1yrSuQFM7w5sUns35RPTl634e4W1LldInc8XHu9wcJH82oGna4h5ZP6L3V58K4I9L7iF3hBBDnY3N0wCfKO"]);
    const query="Помощник в экосистеме HalNet";
    const relevantDocs = (await rag.search(query, 3)).filter(doc=>doc.similarity>0.6);
    const context = relevantDocs.map(doc => doc.text).join('\n\n');
    console.log(context);
}

start();*/