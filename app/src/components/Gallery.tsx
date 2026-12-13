import { Dispatch, SetStateAction } from "react";
import GalleryPhoto from "./GalleryPhoto";
import { getImageUrl } from "@/lib/img";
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
                    <GalleryPhoto url={getImageUrl(imgURL)} deleteFunc={() => deleteByURL(imgURL)} canDelete={canDelete} key={crypto.randomUUID()}></GalleryPhoto>
                )
            })}
        </div>
    )
}

export default Gallery;