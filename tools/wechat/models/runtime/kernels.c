// Inference only for the two fixed Running World FP32 graphs. Each pointer
// is a byte offset into the preallocated arena. Shapes use contiguous NCHW.
typedef const float *Input;
typedef float *Output;
typedef float v4 __attribute__((vector_size(16),aligned(1),may_alias));
#define V(p) (*(v4*)(p))
static inline float maxf(float a,float b) { return a>b?a:b; }

// Pointwise convolutions dominate both networks. Tile output channels and
// consecutive spatial samples so each input is reused four times.
void point(Input x,Input w,Input b,Output y,int channels,int outputs,int size) {
  int oc=0;
  for(;oc+4<=outputs;oc+=4) {
    int p=0;
    for(;p+8<=size;p+=8) {
      v4 a={0},aa={0},c={0},cc={0},d={0},dd={0},e={0},ee={0};
      for(int k=0;k<channels;k++) {
        Input wk=w+oc*channels+k;
        v4 s=V(x+k*size+p),t=V(x+k*size+p+4);
        a+=s*wk[0]; aa+=t*wk[0];
        c+=s*wk[channels]; cc+=t*wk[channels];
        d+=s*wk[2*channels]; dd+=t*wk[2*channels];
        e+=s*wk[3*channels]; ee+=t*wk[3*channels];
      }
      Output out=y+oc*size+p;
      V(out)=a+b[oc]; V(out+4)=aa+b[oc];
      V(out+size)=c+b[oc+1]; V(out+size+4)=cc+b[oc+1];
      V(out+2*size)=d+b[oc+2]; V(out+2*size+4)=dd+b[oc+2];
      V(out+3*size)=e+b[oc+3]; V(out+3*size+4)=ee+b[oc+3];
    }
    for(;p<size;p++){
      float a=0,c=0,d=0,e=0;
      for(int k=0;k<channels;k++){
        Input wk=w+oc*channels+k;
        float v=x[k*size+p];
        a+=v*wk[0];c+=v*wk[channels];d+=v*wk[2*channels];e+=v*wk[3*channels];
      }
      y[oc*size+p]=a+b[oc]; y[(oc+1)*size+p]=c+b[oc+1];
      y[(oc+2)*size+p]=d+b[oc+2];y[(oc+3)*size+p]=e+b[oc+3];
    }
  }
  for(;oc<outputs;oc++)for(int p=0;p<size;p++){
    float sum=0;
    for(int k=0;k<channels;k++)sum+=x[k*size+p]*w[oc*channels+k];
    y[oc*size+p]=sum+b[oc];
  }
}

// Input convolutions, depthwise 3x3 / 5x5, and the final pose heads.
// Pads outside the image contribute zero, including asymmetric stride-2 pads.
void conv(Input x,Input w,Input b,Output y,int ch,int h,int width,int outch,int oh,int ow,int k,int stride,int padY,int padX,int depth) {
  const int ic=depth?1:ch;
  for(int o=0;o<outch;o++)for(int i=0;i<oh;i++)for(int j=0;j<ow;j++){
    int sy=i*stride-padY,sx=j*stride-padX;
    float sum=0;
    for(int q=0;q<ic;q++)for(int r=0;r<k;r++){
      int row=sy+r;
      if((unsigned)row>=(unsigned)h)continue;
      int start=sx<0?-sx:0,end=sx+k>width?width-sx:k;
      Input p=x+((depth?o:q)*h+row)*width;
      Input a=w+((o*ic+q)*k+r)*k;
      for(int c=start;c<end;c++)sum+=p[sx+c]*a[c];
    }
    y[(o*oh+i)*ow+j]=sum+b[o];
  }
}
void add(Input x,Input y,Output out,int n){ for(int i=0;i<n;i++)out[i]=x[i]+y[i]; }
void activate(Input x,Output y,int n,int clip){
  for(int i=0;i<n;i++){float a=maxf(0,x[i]);y[i]=clip&&a>6?6:a;}
}
void maxpool(Input x,Output y,int c,int h,int w){
  for(int k=0;k<c;k++)for(int i=0;i<h;i+=2)for(int j=0;j<w;j+=2){
    Input p=x+(k*h+i)*w+j;
    *y++=maxf(maxf(p[0],p[1]),maxf(p[w],p[w+1]));
  }
}
void transpose(Input x,Output y,int c,int size,int toHwc){
  for(int i=0;i<size;i++)for(int k=0;k<c;k++){
    if(toHwc)y[i*c+k]=x[k*size+i];else y[k*size+i]=x[i*c+k];
  }
}
void expand(Input x,Output y,int c,int h,int w){
  // ONNX DepthToSpace, DCR, block size 2.
  for(int k=0;k<c;k++)for(int i=0;i<2*h;i++)for(int j=0;j<2*w;j++){
    int depth=((i%2)*2+j%2)*c+k;
    *y++=x[(depth*h+i/2)*w+j/2];
  }
}
void resize2(Input x,Output y,int c,int h,int w){
  // Bilinear 2x with half-pixel centres and replicated boundaries.
  for(int k=0;k<c;k++){
    for(int i=0;i<h*2;i++){
      int a=i/2,b=a+(i%2?1:-1);
      if((unsigned)b>=(unsigned)h)b=a;
      for(int j=0;j<w*2;j++){
        int l=j/2,r=l+(j%2?1:-1);
        if((unsigned)r>=(unsigned)w)r=l;
        *y++=(9*x[a*w+l]+3*(x[a*w+r]+x[b*w+l])+x[b*w+r])*(1.f/16.f);
      }
    }
    x+=w*h;
  }
}
