import { Dispatch, SetStateAction } from "react";
import GalleryPhoto from "./GalleryPhoto";
import './css/Gallery.css';

type GalleryProps = {
    imgsURLs: string[];
    setImgsURLs?: Dispatch<SetStateAction<string[]>>;
    canDelete?: boolean;
}

const Gallery = ({imgsURLs, setImgsURLs, canDelete=true}: GalleryProps) => {
    const deleteByURL = (url: string) => {
        if(imgsURLs && setImgsURLs){
            setImgsURLs(prev => prev.filter((url_local: string) => url_local !== url))
        }
    }
    
    return (
        <div className="gallery">
            {imgsURLs.map((imgURL: string) => {
                return (
                    <GalleryPhoto url={`/api/blob_image?pathname=${imgURL.slice(57)}`} deleteFunc={() => deleteByURL(imgURL)} canDelete={canDelete} key={crypto.randomUUID()}></GalleryPhoto>
                )
            })}
        </div>
    )
}

export default Gallery;